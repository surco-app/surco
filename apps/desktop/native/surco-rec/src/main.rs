// Records a pair of channels of an audio input for Surco. It talks in JSON lines: levels and
// what happens on stdout, orders on stdin. See docs/superpowers/specs/2027-01-01-grabadora-design.md
mod take;
mod wav;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    ErrorKind, FromSample, Sample, SampleFormat, SizedSample, StreamInstant, SupportedStreamConfig,
    SupportedStreamConfigRange,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{self, BufRead, BufWriter, Write};
use std::iter;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, sync_channel, Receiver, SendError, Sender, TryRecvError};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use take::{Summary, Take, Wait};

const TICK: Duration = Duration::from_millis(50);
const SYNC: Duration = Duration::from_secs(1);
// What the disk may take to answer before anything is lost.
const BUFFER_SEC: usize = 10;
// What a chosen folder may take to answer before the recording goes to the usual one. Well under
// BUFFER_SEC, as what sounds meanwhile waits there.
const PATIENCE: Duration = Duration::from_secs(3);

// The ones music is made and sold at. What a device offers besides is for voice or for its maker.
const RATES: [u32; 6] = [44_100, 48_000, 88_200, 96_000, 176_400, 192_000];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Target {
    path: String,
    // Where to record if that cannot be written, such as a folder on a disk that is gone.
    spare: Option<String>,
    pair: usize,
    // Not before the pair sounds.
    #[serde(default)]
    on_sound: bool,
}

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "lowercase")]
enum Order {
    Record(Target),
    Pause,
    Resume,
    Stop,
}

enum Word {
    Order(Order),
    Unread(String),
    // Surco has gone, or wants this over.
    End,
}

fn say(v: Value) {
    let mut out = io::stdout().lock();
    // With nobody left to read there is still a file to close.
    let _ = writeln!(out, "{v}").and_then(|_| out.flush());
}

fn fail(kind: &str, message: impl ToString) {
    say(json!({ "event": "error", "kind": kind, "message": message.to_string() }));
}

// How the device would be listened to at another rate, with as many of its channels as it can. None
// if it does not admit the rate.
fn config_at(
    own: &SupportedStreamConfig,
    configs: &[SupportedStreamConfigRange],
    rate: u32,
) -> Option<SupportedStreamConfig> {
    configs
        .iter()
        .filter_map(|range| range.try_with_sample_rate(rate))
        .max_by_key(|c| {
            (
                c.channels().min(own.channels()),
                c.sample_format() == own.sample_format(),
            )
        })
        // macOS adds up here the channels of every stream of the device, and listens to the first.
        .map(|c| {
            SupportedStreamConfig::new(
                c.channels().min(own.channels()),
                rate,
                *c.buffer_size(),
                c.sample_format(),
            )
        })
}

// At the fastest rates some devices leave channels out, and the DJ could be recording one of them.
fn offered(own: &SupportedStreamConfig, configs: &[SupportedStreamConfigRange]) -> Vec<u32> {
    RATES
        .into_iter()
        .filter(|rate| {
            config_at(own, configs, *rate).is_some_and(|c| c.channels() >= own.channels())
        })
        .collect()
}

fn configs_of(device: &cpal::Device) -> Vec<SupportedStreamConfigRange> {
    device
        .supported_input_configs()
        .into_iter()
        .flatten()
        .collect()
}

fn list() -> Result<(), String> {
    let host = cpal::default_host();
    let default = host.default_input_device().and_then(|d| d.id().ok());
    let devices: Vec<Value> = host
        .input_devices()
        .map_err(|e| e.to_string())?
        .filter_map(|d| {
            let id = d.id().ok()?;
            let c = d.default_input_config().ok()?;
            Some(json!({
                // Two inputs can share a name, as the two of a webcam do. Their id tells them apart
                // and is the same the next time, unless one with no serial number changes port.
                "id": id.to_string(), "name": d.description().ok()?.name(),
                "channels": c.channels(), "rate": c.sample_rate(),
                "rates": offered(&c, &configs_of(&d)),
                "default": Some(&id) == default.as_ref(),
            }))
        })
        .collect();
    say(json!({ "event": "devices", "devices": devices }));
    Ok(())
}

#[derive(Debug, PartialEq)]
enum Meaning {
    Nothing,
    // Something took too long and the device went on without it.
    Overload,
    Ended,
}

// What an error of a stream that was already open means. cpal tells of an overload and of a device
// that is gone through the same door. What is not known ends it: a recording of nothing is worse.
fn meaning(kind: ErrorKind) -> Meaning {
    match kind {
        ErrorKind::Xrun => Meaning::Overload,
        ErrorKind::DeviceChanged | ErrorKind::RealtimeDenied => Meaning::Nothing,
        _ => Meaning::Ended,
    }
}

// What is missing since the last look, as the audio thread counts it.
#[derive(Default)]
struct Gaps {
    lost: AtomicU64,
    missed: AtomicU64,
    overloads: AtomicU64,
    overloaded: AtomicBool,
}

impl Gaps {
    fn overload(&self) {
        self.overloads.fetch_add(1, Ordering::Relaxed);
        self.overloaded.store(true, Ordering::Relaxed);
    }
}

#[derive(Clone, Copy, Default)]
struct Holes {
    // Frames that are not in the block, and come after it.
    lost: u64,
    // Frames that are in the block as silence.
    missed: u64,
    overloads: u64,
}

// Tells how many frames are missing by when each block was captured.
struct Clock {
    rate: u32,
    due: Option<StreamInstant>,
    // The same had the last block been on time, for an overload that is told of a block late.
    due_before: Option<StreamInstant>,
}

impl Clock {
    // What two clocks differ by with nothing missing.
    const TREMBLE: Duration = Duration::from_millis(1);

    fn new(rate: u32) -> Self {
        Clock {
            rate,
            due: None,
            due_before: None,
        }
    }

    // Only after an overload. Without one, a block that says it is late is a clock that is wrong,
    // and silence in the middle of the music would be a fault of Surco.
    fn missing(&mut self, captured: StreamInstant, frames: usize, overloaded: bool) -> usize {
        let late = self
            .due_before
            .filter(|_| overloaded)
            .and_then(|due| captured.checked_duration_since(due))
            // A computer that slept is not one that was late.
            .filter(|late| *late >= Self::TREMBLE && late.as_secs() < BUFFER_SEC as u64)
            .unwrap_or_default();
        let length = Duration::from_secs_f64(frames as f64 / self.rate as f64);
        let from = if overloaded { Some(captured) } else { self.due };
        self.due_before = from.unwrap_or(captured).checked_add(length);
        self.due = captured.checked_add(length);
        (late.as_secs_f64() * self.rate as f64).round() as usize
    }
}

// What the audio thread hands over. It never waits nor asks for memory: with no room it only
// counts what it drops.
struct Inlet {
    samples: rtrb::Producer<f32>,
    gaps: Arc<Gaps>,
    channels: usize,
    clock: Clock,
}

impl Inlet {
    fn new(samples: rtrb::Producer<f32>, gaps: Arc<Gaps>, rate: u32, channels: usize) -> Self {
        Inlet {
            samples,
            gaps,
            channels,
            clock: Clock::new(rate),
        }
    }

    fn take<T: Sample>(&mut self, data: &[T], captured: StreamInstant)
    where
        f32: FromSample<T>,
    {
        let frames = data.len() / self.channels;
        let overloaded = self.gaps.overloaded.swap(false, Ordering::Relaxed);
        let missing = self.clock.missing(captured, frames, overloaded);
        if missing > 0 {
            let silence = iter::repeat_n(0.0, missing * self.channels);
            let count = if self.put(silence) {
                &self.gaps.missed
            } else {
                &self.gaps.lost
            };
            count.fetch_add(missing as u64, Ordering::Release);
        }
        if !self.put(data.iter().map(|s| f32::from_sample(*s))) {
            self.gaps.lost.fetch_add(frames as u64, Ordering::Release);
        }
    }

    // After a hole nothing goes in until the other end has taken it, not even what would fit: it
    // would be read before the silence it comes after.
    fn put(&mut self, samples: impl ExactSizeIterator<Item = f32>) -> bool {
        if self.gaps.lost.load(Ordering::Acquire) > 0 {
            return false;
        }
        let chunk = self.samples.write_chunk_uninit(samples.len());
        chunk.map(|chunk| chunk.fill_from_iter(samples)).is_ok()
    }
}

// The other end, where there is all the time of the buffer.
struct Feed {
    samples: rtrb::Consumer<f32>,
    gaps: Arc<Gaps>,
    channels: usize,
    block: Vec<f32>,
}

impl Feed {
    fn new(samples: rtrb::Consumer<f32>, gaps: Arc<Gaps>, channels: usize) -> Self {
        Feed {
            samples,
            gaps,
            channels,
            block: Vec::new(),
        }
    }

    // Leaves in `block` all there is, and says what is missing.
    fn next(&mut self) -> Holes {
        // Looked at before the samples, as what is dropped after them belongs to the next round, and
        // taken after counting them, as from then on there can be some that come behind it.
        let hole = self.gaps.lost.load(Ordering::Acquire) > 0;
        let missed = self.gaps.missed.swap(0, Ordering::Relaxed);
        let overloads = self.gaps.overloads.swap(0, Ordering::Relaxed);
        let whole = self.samples.slots() / self.channels * self.channels;
        let lost = if hole {
            self.gaps.lost.swap(0, Ordering::AcqRel)
        } else {
            0
        };
        let holes = Holes {
            lost,
            missed,
            overloads,
        };
        self.block.clear();
        if let Ok(chunk) = self.samples.read_chunk(whole) {
            let (a, b) = chunk.as_slices();
            self.block.extend_from_slice(a);
            self.block.extend_from_slice(b);
            chunk.commit_all();
        }
        holes
    }
}

fn open<T: SizedSample + Send + 'static>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    mut inlet: Inlet,
    broken: Sender<String>,
) -> Result<cpal::Stream, cpal::Error>
where
    f32: FromSample<T>,
{
    let gaps = inlet.gaps.clone();
    device.build_input_stream(
        config,
        move |data: &[T], info: &cpal::InputCallbackInfo| {
            inlet.take(data, info.timestamp().capture)
        },
        // macOS tells of an overload from the audio thread, so nothing is made nor sent for one.
        move |e| match meaning(e.kind()) {
            Meaning::Nothing => {}
            Meaning::Overload => gaps.overload(),
            Meaning::Ended => {
                let _ = broken.send(e.to_string());
            }
        },
        None,
    )
}

fn orders() -> Receiver<Word> {
    let (tx, rx) = channel();
    thread::spawn(move || {
        for line in io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            let word = match serde_json::from_str(&line) {
                Ok(order) => Word::Order(order),
                Err(e) => Word::Unread(e.to_string()),
            };
            if tx.send(word).is_err() {
                return;
            }
        }
        let _ = tx.send(Word::End);
    });
    rx
}

// A new file, in the next free name if that one is taken: what is there may be another recording.
fn create(path: &str) -> io::Result<(File, String)> {
    let stem = path.strip_suffix(".wav").unwrap_or(path);
    let mut name = path.to_string();
    let mut n = 1;
    loop {
        match OpenOptions::new().write(true).create_new(true).open(&name) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                n += 1;
                name = format!("{stem} {n}.wav");
            }
            opened => return opened.map(|file| (file, name)),
        }
    }
}

// A new file with its beginning, or none at all.
fn made<T>(path: &str, fill: &impl Fn(File) -> io::Result<T>) -> io::Result<(T, String)> {
    let (file, path) = create(path)?;
    match fill(file) {
        Ok(filled) => Ok((filled, path)),
        Err(e) => {
            let _ = std::fs::remove_file(&path);
            Err(e)
        }
    }
}

impl Target {
    fn open<T: Send + 'static>(
        &self,
        patience: Duration,
        fill: impl Fn(File) -> io::Result<T> + Send + Sync + 'static,
    ) -> io::Result<(T, String)> {
        let Some(spare) = &self.spare else {
            return made(&self.path, &fill);
        };
        let fill = Arc::new(fill);
        // With no room in the channel, it is known whether somebody took the file.
        let (tx, rx) = sync_channel(0);
        let (path, filling) = (self.path.clone(), fill.clone());
        thread::spawn(move || {
            if let Err(SendError(Ok((late, path)))) = tx.send(made(&path, &*filling)) {
                // Windows does not delete an open file.
                drop(late);
                let _ = std::fs::remove_file(path);
            }
        });
        if let Ok(Ok(done)) = rx.recv_timeout(patience) {
            return Ok(done);
        }
        drop(rx);
        if let Some(folder) = Path::new(spare).parent() {
            std::fs::create_dir_all(folder)?;
        }
        made(spare, &*fill)
    }
}

struct Session {
    rate: u32,
    channels: usize,
    take: Option<(Take<BufWriter<File>>, String)>,
    waiting: Option<(Wait, Target)>,
}

impl Session {
    fn new(rate: u32, channels: usize) -> Self {
        Session {
            rate,
            channels,
            take: None,
            waiting: None,
        }
    }

    fn start(&mut self, target: Target) {
        if self.take.is_some() || self.waiting.is_some() {
            return fail("busy", "already recording");
        }
        if !target.on_sound {
            return self.begin(&target, None);
        }
        match Wait::new(self.rate, self.channels, target.pair) {
            Ok(wait) => {
                self.waiting = Some((wait, target));
                say(json!({ "event": "waiting" }));
            }
            Err(e) => fail("write", e),
        }
    }

    fn begin(&mut self, target: &Target, wait: Option<Wait>) {
        let (rate, channels, pair) = (self.rate, self.channels, target.pair);
        let begun = target.open(PATIENCE, move |file| {
            let mut take = Take::new(BufWriter::new(file), rate, channels, pair)?;
            if let Some(wait) = &wait {
                take.lead(wait)?;
            }
            // A full disk only says so once it is written to.
            take.sync()?;
            Ok(take)
        });
        match begun {
            Ok((take, path)) => {
                say(json!({ "event": "recording", "path": path, "rate": self.rate }));
                self.take = Some((take, path));
            }
            Err(e) => fail("write", e),
        }
    }

    // What has come since the last time.
    fn take_in(&mut self, feed: &mut Feed) {
        let holes = feed.next();
        self.hear(&feed.block, holes);
    }

    fn hear(&mut self, block: &[f32], holes: Holes) {
        let mut from = 0;
        if let Some((mut wait, target)) = self.waiting.take() {
            let Some(at) = wait.hear(block) else {
                if holes.lost + holes.missed + holes.overloads > 0 {
                    wait.forget();
                }
                self.waiting = Some((wait, target));
                return;
            };
            from = at;
            self.begin(&target, Some(wait));
        }
        self.write(|t| t.push(&block[from..]));
        self.write(|t| t.lose(holes.lost));
        self.write(|t| {
            t.missed(holes.missed, holes.overloads);
            Ok(())
        });
    }

    fn stop(&mut self, why: &str) {
        if self.waiting.take().is_some() {
            // There is no file to tell of, and whatever else ended it is told on its own.
            if why == "asked" {
                say(json!({ "event": "unheard" }));
            }
            return;
        }
        let Some((take, path)) = self.take.take() else {
            return;
        };
        match take.finish() {
            Ok((_, summary)) => say(stopped(why, &path, self.rate, &summary)),
            Err(e) => fail("write", e),
        }
    }

    // What came before an order still belongs to the recording it is for. Trying a disk takes
    // seconds, and a stop can have been waiting behind it.
    fn heed(&mut self, order: Order, feed: &mut Feed) {
        self.catch_up(feed);
        self.obey(order);
    }

    fn end(&mut self, why: &str, feed: &mut Feed) {
        self.catch_up(feed);
        self.stop(why);
    }

    fn catch_up(&mut self, feed: &mut Feed) {
        if self.take.is_some() {
            self.take_in(feed);
        }
    }

    fn obey(&mut self, order: Order) {
        match order {
            Order::Record(target) => self.start(target),
            Order::Stop => self.stop("asked"),
            Order::Pause | Order::Resume => {
                if let Some((take, _)) = &mut self.take {
                    take.pause(matches!(order, Order::Pause));
                }
            }
        }
    }

    // A disk that is full or gone: what is in the file so far is kept.
    fn write(&mut self, job: impl FnOnce(&mut Take<BufWriter<File>>) -> io::Result<()>) {
        let Some((take, _)) = &mut self.take else {
            return;
        };
        if let Err(e) = job(take) {
            fail("write", e);
            self.stop("write");
        }
    }
}

fn stopped(why: &str, path: &str, rate: u32, s: &Summary) -> Value {
    json!({
        "event": "stopped", "why": why, "path": path, "rate": rate, "frames": s.frames,
        "bits": s.bits, "peak": s.peak, "clips": s.clips, "lost": s.lost,
        "overloads": s.overloads,
    })
}

fn run(mut session: Session, mut feed: Feed, words: Receiver<Word>, broken: Receiver<String>) {
    let mut synced = Instant::now();
    loop {
        thread::sleep(TICK);
        session.take_in(&mut feed);
        if synced.elapsed() >= SYNC {
            synced = Instant::now();
            session.write(|t| t.sync());
        }
        let mut peaks = vec![0f32; session.channels];
        for frame in feed.block.chunks_exact(session.channels) {
            for (peak, x) in peaks.iter_mut().zip(frame) {
                *peak = peak.max(x.abs());
            }
        }
        let (frames, clips) = session
            .take
            .as_ref()
            .map_or((0, 0), |(t, _)| (t.frames(), t.clips()));
        say(json!({ "event": "levels", "peaks": peaks, "frames": frames, "clips": clips }));
        if let Ok(message) = broken.try_recv() {
            session.end("device", &mut feed);
            return fail("device", message);
        }
        loop {
            match words.try_recv() {
                Ok(Word::Order(order)) => session.heed(order, &mut feed),
                Ok(Word::Unread(message)) => fail("order", message),
                Ok(Word::End) | Err(TryRecvError::Disconnected) => {
                    return session.end("closed", &mut feed);
                }
                Err(TryRecvError::Empty) => break,
            }
        }
    }
}

// The rate the device had before Surco asked for another, unless somebody has changed it since.
fn rate_to_put_back(own: u32, asked: u32, now: Option<u32>) -> Option<u32> {
    (own != asked && now == Some(asked)).then_some(own)
}

// On macOS another rate is set for the whole computer, and cpal leaves it there. Opening the device
// as it was is what sets it back, with no need to listen.
fn put_back(device: &cpal::Device, own: &SupportedStreamConfig, asked: u32) {
    let now = device.default_input_config().ok().map(|c| c.sample_rate());
    if rate_to_put_back(own.sample_rate(), asked, now).is_some() {
        let (samples, _) = rtrb::RingBuffer::new(0);
        let channels = own.channels() as usize;
        let inlet = Inlet::new(samples, Arc::default(), own.sample_rate(), channels);
        if let Err(e) = open_as(device, own, inlet, channel().0) {
            fail("rate", e);
        }
    }
}

fn open_as(
    device: &cpal::Device,
    config: &SupportedStreamConfig,
    inlet: Inlet,
    broken: Sender<String>,
) -> Result<cpal::Stream, String> {
    match config.sample_format() {
        SampleFormat::F32 => open::<f32>(device, config.config(), inlet, broken),
        SampleFormat::I32 => open::<i32>(device, config.config(), inlet, broken),
        SampleFormat::I16 => open::<i16>(device, config.config(), inlet, broken),
        other => return Err(format!("unknown sample format {other}")),
    }
    .map_err(|e| e.to_string())
}

fn listen(id: &str, rate: Option<u32>) -> Result<(), String> {
    let id = id.parse().map_err(|e: cpal::Error| e.to_string())?;
    let device = cpal::default_host()
        .device_by_id(&id)
        .ok_or("no such device")?;
    let own = device.default_input_config().map_err(|e| e.to_string())?;
    if let Some(rate) = rate.filter(|rate| *rate != own.sample_rate()) {
        let done = config_at(&own, &configs_of(&device), rate)
            .ok_or(format!("no such rate: {rate}"))
            .and_then(|config| listen_as(&device, &id, &config));
        put_back(&device, &own, rate);
        match done {
            Ok(()) => return Ok(()),
            // Better at its own than not at all.
            Err(e) => fail("rate", e),
        }
    }
    listen_as(&device, &id, &own)
}

// An error only if it could not begin.
fn listen_as(
    device: &cpal::Device,
    id: &cpal::DeviceId,
    config: &SupportedStreamConfig,
) -> Result<(), String> {
    let (rate, channels) = (config.sample_rate(), config.channels() as usize);
    let (samples, consumer) = rtrb::RingBuffer::new(rate as usize * channels * BUFFER_SEC);
    let gaps = Arc::new(Gaps::default());
    let inlet = Inlet::new(samples, gaps.clone(), rate, channels);
    let (tx, broken) = channel();
    let stream = open_as(device, config, inlet, tx)?;
    // On macOS cpal gives every rate the channels of the one in use, so those of another are only
    // known once the device is at it.
    let now = device.default_input_config();
    if now.is_ok_and(|now| now.channels() < config.channels()) {
        return Err(format!("fewer channels at {rate}"));
    }
    stream.play().map_err(|e| e.to_string())?;
    say(
        json!({ "event": "listening", "device": id.to_string(), "channels": channels, "rate": rate }),
    );
    run(
        Session::new(rate, channels),
        Feed::new(consumer, gaps, channels),
        orders(),
        broken,
    );
    Ok(())
}

// A 12-channel mixer that is not there, with a 24-bit tone on 11/12, so that everything but
// the driver can be tried with no device and no permission. The tone begins after `silence` seconds.
fn pretend(silence: u64) -> Result<(), String> {
    let (rate, channels) = (48_000u32, 12usize);
    let (samples, consumer) = rtrb::RingBuffer::new(rate as usize * channels * BUFFER_SEC);
    let gaps = Arc::new(Gaps::default());
    let mut inlet = Inlet::new(samples, gaps.clone(), rate, channels);
    let (_alive, broken) = channel();
    thread::spawn(move || {
        let start = Instant::now();
        let mut at = 0u64;
        loop {
            thread::sleep(Duration::from_millis(10));
            let until = (start.elapsed().as_secs_f64() * rate as f64) as u64;
            let mut block = Vec::new();
            for n in at..until {
                let on = n >= silence * rate as u64;
                let x = on as u8 as f64
                    * (n as f64 * 440.0 * std::f64::consts::TAU / rate as f64).sin()
                    * 0.5;
                block.extend((0..channels).map(|c| if c >= 10 { x as f32 } else { 0.0 }));
            }
            at = until;
            inlet.take(&block, StreamInstant::from_secs_f64(0.0));
        }
    });
    say(json!({ "event": "listening", "device": "pretend", "channels": channels, "rate": rate }));
    run(
        Session::new(rate, channels),
        Feed::new(consumer, gaps, channels),
        orders(),
        broken,
    );
    Ok(())
}

const USAGE: &str =
    "usage: surco-rec list | listen --device <id> [--rate <n>] | pretend [--silence <seconds>]";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let done = match args.as_slice() {
        ["list"] => list(),
        ["listen", "--device", id] => listen(id, None),
        ["listen", "--device", id, "--rate", rate] => rate
            .parse()
            .map_err(|_| format!("not a rate: {rate}"))
            .and_then(|rate| listen(id, Some(rate))),
        ["pretend"] => pretend(0),
        ["pretend", "--silence", sec] => pretend(sec.parse().unwrap_or(0)),
        _ => Err(USAGE.into()),
    };
    if let Err(message) = done {
        fail("open", message);
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cpal::SupportedBufferSize;
    use std::path::PathBuf;

    const CHANNELS: usize = 2;

    // A folder of its own for each test, which run at once.
    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("surco-rec-{}-{name}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            Folder(dir)
        }

        fn path(&self, name: &str) -> String {
            self.0.join(name).to_str().unwrap().into()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn session() -> Session {
        Session::new(4, CHANNELS)
    }

    fn record(path: String, spare: Option<String>, on_sound: bool) -> Order {
        Order::Record(Target {
            path,
            spare,
            pair: 0,
            on_sound,
        })
    }

    fn frames_of(path: &str) -> u64 {
        (std::fs::metadata(path).unwrap().len() - 80) / 6
    }

    #[test]
    fn makes_no_file_until_it_sounds_and_then_holds_what_came_before() {
        let folder = Folder::new("sounds");
        let path = folder.path("a.wav");
        let mut s = session();
        s.obey(record(path.clone(), None, true));
        s.hear(&[0.0; 3 * CHANNELS], Holes::default());
        assert!(!std::path::Path::new(&path).exists());
        s.hear(&[0.0, 0.0, 0.5, 0.5, 0.0, 0.0], Holes::default());
        // Once it has begun, silence is recorded too.
        s.hear(&[0.0; 2 * CHANNELS], Holes::default());
        s.obey(Order::Stop);
        assert_eq!(frames_of(&path), 8);
    }

    #[test]
    fn leaves_no_file_when_it_is_stopped_before_it_sounds() {
        let folder = Folder::new("silent");
        let path = folder.path("a.wav");
        let mut s = session();
        s.obey(record(path.clone(), None, true));
        s.hear(&[0.0; CHANNELS], Holes::default());
        s.obey(Order::Stop);
        s.hear(&[0.5; CHANNELS], Holes::default());
        assert!(!std::path::Path::new(&path).exists());
    }

    #[test]
    fn records_in_the_spare_place_when_the_first_one_is_gone() {
        let folder = Folder::new("spare");
        let lost = folder.path("gone/a.wav");
        // The usual folder is made by the first recording that needs it.
        let spare = folder.path("usual/a.wav");
        let mut s = session();
        s.obey(record(lost.clone(), Some(spare.clone()), false));
        s.hear(&[0.5; CHANNELS], Holes::default());
        s.obey(Order::Stop);
        assert_eq!(frames_of(&spare), 1);
        assert!(!folder.0.join("gone").exists());
    }

    #[test]
    fn leaves_the_spare_place_alone_when_the_first_one_will_do() {
        let folder = Folder::new("chosen");
        let path = folder.path("a.wav");
        let mut s = session();
        s.obey(record(
            path.clone(),
            Some(folder.path("usual/a.wav")),
            false,
        ));
        s.obey(Order::Stop);
        assert_eq!(frames_of(&path), 0);
        assert!(!folder.0.join("usual").exists());
    }

    // At the fastest rates some devices bring fewer channels.
    fn configs(all: &[(u16, u32, u32)]) -> Vec<SupportedStreamConfigRange> {
        all.iter()
            .map(|(channels, min, max)| {
                SupportedStreamConfigRange::new(
                    *channels,
                    *min,
                    *max,
                    SupportedBufferSize::Unknown,
                    SampleFormat::F32,
                )
            })
            .collect()
    }

    fn own(channels: u16) -> SupportedStreamConfig {
        configs(&[(channels, 48_000, 48_000)])[0].with_sample_rate(48_000)
    }

    #[test]
    fn offers_the_rates_for_music_that_the_device_admits() {
        let of = |all: &[(u16, u32, u32)]| offered(&own(2), &configs(all));
        assert_eq!(
            of(&[(2, 8_000, 8_000), (2, 48_000, 48_000), (2, 44_100, 44_100)]),
            [44_100, 48_000]
        );
        assert_eq!(of(&[(2, 44_100, 96_000)]), [44_100, 48_000, 88_200, 96_000]);
        assert_eq!(of(&[(2, 16_000, 16_000)]), [0; 0]);
    }

    #[test]
    fn offers_no_rate_that_leaves_channels_out() {
        let all = configs(&[(12, 44_100, 96_000), (2, 44_100, 192_000)]);
        assert_eq!(offered(&own(12), &all), [44_100, 48_000, 88_200, 96_000]);
    }

    #[test]
    fn listens_to_the_channels_there_are_at_the_rate() {
        let all = configs(&[(12, 44_100, 96_000), (8, 192_000, 192_000)]);
        let at = |rate| config_at(&own(12), &all, rate).map(|c| (c.channels(), c.sample_rate()));
        assert_eq!(at(96_000), Some((12, 96_000)));
        assert_eq!(at(192_000), Some((8, 192_000)));
        assert_eq!(at(176_400), None);
    }

    // macOS adds up the channels of every stream of a device, and listens to one.
    #[test]
    fn listens_at_another_rate_to_no_more_channels_than_at_its_own() {
        let all = configs(&[(4, 44_100, 96_000)]);
        let config = config_at(&own(2), &all, 96_000).unwrap();
        assert_eq!((config.channels(), config.sample_rate()), (2, 96_000));
        assert!(offered(&own(2), &all).contains(&96_000));
    }

    #[test]
    fn puts_back_only_the_rate_surco_changed() {
        assert_eq!(rate_to_put_back(48_000, 96_000, Some(96_000)), Some(48_000));
        // Another program chose one meanwhile, or the device never took the one of Surco.
        assert_eq!(rate_to_put_back(48_000, 96_000, Some(44_100)), None);
        assert_eq!(rate_to_put_back(48_000, 96_000, Some(48_000)), None);
        assert_eq!(rate_to_put_back(48_000, 48_000, Some(48_000)), None);
        // Unplugged.
        assert_eq!(rate_to_put_back(48_000, 96_000, None), None);
    }

    fn target(path: String, spare: Option<String>) -> Target {
        Target {
            path,
            spare,
            pair: 0,
            on_sound: false,
        }
    }

    fn full() -> io::Error {
        io::ErrorKind::StorageFull.into()
    }

    #[test]
    fn leaves_no_file_of_an_attempt_that_failed() {
        let folder = Folder::new("failed");
        let path = folder.path("a.wav");
        assert!(made(&path, &|_| Err::<(), _>(full())).is_err());
        assert!(!Path::new(&path).exists());
    }

    #[test]
    fn takes_the_next_free_name_and_never_touches_what_is_there() {
        let folder = Folder::new("taken");
        let path = folder.path("a.wav");
        std::fs::write(&path, "one").unwrap();
        std::fs::write(folder.path("a 2.wav"), "two").unwrap();
        assert_eq!(made(&path, &|_| Ok(())).unwrap().1, folder.path("a 3.wav"));
        assert!(made(&path, &|_| Err::<(), _>(full())).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"one");
        assert_eq!(std::fs::read(folder.path("a 2.wav")).unwrap(), b"two");
        assert!(Path::new(&folder.path("a 3.wav")).exists());
        assert!(!Path::new(&folder.path("a 4.wav")).exists());
    }

    // A disk can take the file and have no room for the second before the sound.
    #[test]
    fn goes_to_the_spare_place_when_the_beginning_does_not_fit() {
        let folder = Folder::new("full");
        let (path, spare) = (folder.path("a.wav"), folder.path("usual/b.wav"));
        let tries = AtomicU64::new(0);
        let fill = move |_| match tries.fetch_add(1, Ordering::Relaxed) {
            0 => Err(full()),
            n => Ok(n),
        };
        let (n, at) = target(path.clone(), Some(spare.clone()))
            .open(PATIENCE, fill)
            .unwrap();
        assert_eq!((n, at), (1, spare));
        assert!(!Path::new(&path).exists());
    }

    // A network disk that is gone can take minutes to say so.
    #[test]
    fn does_not_wait_for_a_place_that_does_not_answer() {
        let folder = Folder::new("stalled");
        let (path, spare) = (folder.path("a.wav"), folder.path("b.wav"));
        let tries = AtomicU64::new(0);
        let (answer, stalled) = channel::<()>();
        let stalled = std::sync::Mutex::new(stalled);
        let fill = move |_| {
            if tries.fetch_add(1, Ordering::Relaxed) == 0 {
                let _ = stalled.lock().unwrap().recv();
            }
            Ok(())
        };
        let (_, at) = target(path.clone(), Some(spare.clone()))
            .open(Duration::from_millis(50), fill)
            .unwrap();
        assert_eq!(at, spare);
        // It answers in the end, and its file is for nobody.
        answer.send(()).unwrap();
        for _ in 0..200 {
            if !Path::new(&path).exists() {
                return;
            }
            thread::sleep(Duration::from_millis(10));
        }
        panic!("the late file was left behind");
    }

    #[test]
    fn has_the_second_before_on_disk_when_it_says_it_records() {
        let folder = Folder::new("lead");
        let path = folder.path("a.wav");
        let mut s = session();
        s.obey(record(path.clone(), None, true));
        s.hear(&[0.0; 3 * CHANNELS], Holes::default());
        s.hear(&[0.5; CHANNELS], Holes::default());
        assert_eq!(frames_of(&path), 3);
    }

    #[test]
    fn reads_the_orders_as_surco_writes_them() {
        let whole = r#"{"cmd":"record","path":"/a","spare":"/b","pair":5,"onSound":true}"#;
        let Order::Record(t) = serde_json::from_str(whole).unwrap() else {
            panic!("not a record order");
        };
        assert_eq!(
            (t.path.as_str(), t.spare.as_deref(), t.pair, t.on_sound),
            ("/a", Some("/b"), 5, true)
        );
        let Order::Record(t) =
            serde_json::from_str(r#"{"cmd":"record","path":"/a","pair":0}"#).unwrap()
        else {
            panic!("not a record order");
        };
        assert_eq!((t.spare, t.on_sound), (None, false));
    }

    #[test]
    fn only_an_error_that_ends_the_stream_ends_the_recording() {
        assert_eq!(meaning(ErrorKind::Xrun), Meaning::Overload);
        for alive in [ErrorKind::DeviceChanged, ErrorKind::RealtimeDenied] {
            assert_eq!(meaning(alive), Meaning::Nothing);
        }
        for ended in [
            ErrorKind::DeviceNotAvailable,
            ErrorKind::StreamInvalidated,
            ErrorKind::HostUnavailable,
            ErrorKind::DeviceBusy,
            ErrorKind::BackendError,
            ErrorKind::Other,
        ] {
            assert_eq!(meaning(ended), Meaning::Ended);
        }
    }

    fn at_ms(ms: f64) -> StreamInstant {
        StreamInstant::from_secs_f64(100.0 + ms / 1000.0)
    }

    // Blocks of 480 frames at 48 kHz, one every 10 ms.
    #[test]
    fn knows_what_an_overload_left_out_by_when_the_next_block_was_captured() {
        let mut clock = Clock::new(48_000);
        assert_eq!(clock.missing(at_ms(0.0), 480, true), 0);
        assert_eq!(clock.missing(at_ms(10.0), 480, false), 0);
        // Two blocks never came.
        assert_eq!(clock.missing(at_ms(40.0), 480, true), 960);
        assert_eq!(clock.missing(at_ms(50.0), 480, true), 0);
    }

    // Who tells of it is not the one who brings the sound, and can come behind.
    #[test]
    fn knows_it_too_when_the_overload_is_told_of_a_block_late() {
        let mut clock = Clock::new(48_000);
        clock.missing(at_ms(0.0), 480, false);
        assert_eq!(clock.missing(at_ms(30.0), 480, false), 0);
        assert_eq!(clock.missing(at_ms(40.0), 480, true), 960);
        assert_eq!(clock.missing(at_ms(50.0), 480, true), 0);
    }

    #[test]
    fn takes_neither_a_trembling_clock_nor_a_stopped_one_for_a_hole() {
        let mut clock = Clock::new(48_000);
        clock.missing(at_ms(0.0), 480, false);
        // No overload was told of.
        assert_eq!(clock.missing(at_ms(15.0), 480, false), 0);
        // The block before was the one that trembled, and this one is back in time.
        assert_eq!(clock.missing(at_ms(20.5), 480, true), 0);
        assert_eq!(clock.missing(at_ms(27.0), 480, true), 0);
        // Longer than a computer is ever late: it slept.
        assert_eq!(clock.missing(at_ms(60_000.0), 480, true), 0);
        // Counted from the last block, whatever came before.
        assert_eq!(clock.missing(at_ms(60_020.0), 480, true), 480);
    }

    // A clock that runs a little slow all night must not end up as silence at the first overload.
    #[test]
    fn does_not_add_up_the_trembling_of_blocks_long_gone() {
        let mut clock = Clock::new(48_000);
        for ms in [0.0, 15.0, 25.0] {
            clock.missing(at_ms(ms), 480, false);
        }
        assert_eq!(clock.missing(at_ms(35.0), 480, true), 0);
    }

    fn line(slots: usize) -> (Inlet, Feed) {
        let (samples, consumer) = rtrb::RingBuffer::new(slots);
        let gaps = Arc::new(Gaps::default());
        (
            Inlet::new(samples, gaps.clone(), 1_000, CHANNELS),
            Feed::new(consumer, gaps, CHANNELS),
        )
    }

    #[test]
    fn what_an_overload_left_out_is_silence_where_it_was_missing() {
        let (mut inlet, mut feed) = line(64);
        inlet.take(&[0.5; 2 * CHANNELS], at_ms(0.0));
        inlet.gaps.overload();
        // Two frames came and three did not.
        inlet.take(&[0.25; CHANNELS], at_ms(5.0));
        let holes = feed.next();
        assert_eq!(
            feed.block,
            [[0.5; 4].as_slice(), &[0.0; 6], &[0.25; 2]].concat()
        );
        assert_eq!((holes.lost, holes.missed, holes.overloads), (0, 3, 1));
        assert_eq!(feed.next().missed, 0);
    }

    // The frame that came would fit, but then the silence could only go behind it.
    #[test]
    fn puts_nothing_before_the_silence_of_an_overload_that_does_not_fit() {
        let (mut inlet, mut feed) = line(3 * CHANNELS);
        inlet.take(&[0.5; 2 * CHANNELS], at_ms(0.0));
        inlet.gaps.overload();
        inlet.take(&[0.25; CHANNELS], at_ms(5.0));
        let holes = feed.next();
        assert_eq!(feed.block, [0.5; 2 * CHANNELS]);
        assert_eq!((holes.lost, holes.missed), (4, 0));
        // With the hole told, what comes next goes in as always.
        inlet.take(&[0.25; CHANNELS], at_ms(6.0));
        let holes = feed.next();
        assert_eq!(feed.block, [0.25; CHANNELS]);
        assert_eq!(holes.lost, 0);
    }

    #[test]
    fn what_did_not_fit_is_silence_where_it_was_missing() {
        let folder = Folder::new("full-buffer");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(4 * CHANNELS);
        let mut s = session();
        s.obey(record(path.clone(), None, false));
        inlet.take(&[0.5; 3 * CHANNELS], at_ms(0.0));
        inlet.take(&[0.5; 2 * CHANNELS], at_ms(3.0));
        // A shorter block that would fit in what is left.
        inlet.take(&[0.25; CHANNELS], at_ms(5.0));
        s.take_in(&mut feed);
        inlet.take(&[0.25; CHANNELS], at_ms(6.0));
        s.take_in(&mut feed);
        s.obey(Order::Stop);
        let bytes = std::fs::read(&path).unwrap();
        let loud: Vec<bool> = bytes[80..]
            .as_chunks::<6>()
            .0
            .iter()
            .map(|f| f.iter().any(|b| *b != 0))
            .collect();
        assert_eq!(loud, [true, true, true, false, false, false, true]);
    }

    #[test]
    fn goes_on_after_an_overload_and_tells_it_at_the_end() {
        let folder = Folder::new("overload");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(64);
        let mut s = session();
        s.obey(record(path.clone(), None, false));
        inlet.take(&[0.5; 2 * CHANNELS], at_ms(0.0));
        inlet.gaps.overload();
        inlet.take(&[0.25; CHANNELS], at_ms(5.0));
        s.take_in(&mut feed);
        let (_, summary) = s.take.take().unwrap().0.finish().unwrap();
        assert_eq!((summary.frames, summary.lost, summary.overloads), (6, 3, 1));
    }

    // While the disk is being tried nothing is read, and all of it is still to be recorded.
    #[test]
    fn records_what_had_come_by_the_time_it_is_stopped() {
        let folder = Folder::new("stop");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(64);
        let mut s = session();
        s.heed(record(path.clone(), None, false), &mut feed);
        inlet.take(&[0.5; 7 * CHANNELS], at_ms(0.0));
        s.heed(Order::Stop, &mut feed);
        assert_eq!(frames_of(&path), 7);
    }

    #[test]
    fn records_what_came_before_a_pause_and_not_what_came_in_it() {
        let folder = Folder::new("pause");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(64);
        let mut s = session();
        s.heed(record(path.clone(), None, false), &mut feed);
        inlet.take(&[0.5; 2 * CHANNELS], at_ms(0.0));
        s.heed(Order::Pause, &mut feed);
        inlet.take(&[0.5; 5 * CHANNELS], at_ms(2.0));
        s.heed(Order::Resume, &mut feed);
        inlet.take(&[0.5; CHANNELS], at_ms(7.0));
        s.heed(Order::Stop, &mut feed);
        assert_eq!(frames_of(&path), 3);
    }

    #[test]
    fn a_wait_that_is_stopped_makes_no_file_of_a_sound_it_had_not_heard_yet() {
        let folder = Folder::new("late");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(64);
        let mut s = session();
        s.heed(record(path.clone(), None, true), &mut feed);
        inlet.take(&[0.5; CHANNELS], at_ms(0.0));
        s.heed(Order::Stop, &mut feed);
        assert!(!Path::new(&path).exists());
    }

    #[test]
    fn records_what_had_come_by_the_time_the_device_goes_or_surco_closes() {
        let folder = Folder::new("gone");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(64);
        let mut s = session();
        s.heed(record(path.clone(), None, false), &mut feed);
        inlet.take(&[0.5; 3 * CHANNELS], at_ms(0.0));
        s.end("device", &mut feed);
        assert_eq!(frames_of(&path), 3);
    }

    // The second before the sound would have a hole nobody tells of.
    #[test]
    fn what_came_before_an_overload_is_not_what_comes_before_the_music() {
        let folder = Folder::new("before");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(64);
        let mut s = session();
        s.obey(record(path.clone(), None, true));
        inlet.take(&[0.0; CHANNELS], at_ms(0.0));
        inlet.gaps.overload();
        inlet.take(&[0.0; CHANNELS], at_ms(2.0));
        s.take_in(&mut feed);
        inlet.take(&[0.5; CHANNELS], at_ms(3.0));
        s.take_in(&mut feed);
        s.obey(Order::Stop);
        assert_eq!(frames_of(&path), 1);
    }

    // What an overload left out is not always known, and a splice nobody tells of is worse than a
    // shorter beginning.
    #[test]
    fn nor_is_what_came_before_one_that_left_out_nothing_known() {
        let folder = Folder::new("unknown");
        let path = folder.path("a.wav");
        let (mut inlet, mut feed) = line(64);
        let mut s = session();
        s.obey(record(path.clone(), None, true));
        inlet.take(&[0.0; CHANNELS], at_ms(0.0));
        inlet.gaps.overload();
        inlet.take(&[0.0; CHANNELS], at_ms(1.0));
        s.take_in(&mut feed);
        inlet.take(&[0.5; CHANNELS], at_ms(2.0));
        s.take_in(&mut feed);
        s.obey(Order::Stop);
        assert_eq!(frames_of(&path), 1);
    }

    #[test]
    fn tells_at_the_end_what_was_missing() {
        let summary = Summary {
            frames: 6,
            bits: 24,
            peak: 0.5,
            clips: 0,
            lost: 3,
            overloads: 2,
        };
        let told = stopped("asked", "/a.wav", 48_000, &summary);
        assert_eq!((&told["lost"], &told["overloads"]), (&json!(3), &json!(2)));
    }
}
