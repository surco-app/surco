// Records a pair of channels of an audio input for Surco. It talks in JSON lines: levels and
// what happens on stdout, orders on stdin. See docs/superpowers/specs/2027-01-01-grabadora-design.md
mod take;
mod wav;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SampleFormat, SizedSample};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{self, BufRead, BufWriter, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, sync_channel, Receiver, SendError, Sender, TryRecvError};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use take::{Take, Wait};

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

fn offered(ranges: impl IntoIterator<Item = (u32, u32)>) -> Vec<u32> {
    let ranges: Vec<_> = ranges.into_iter().collect();
    RATES
        .into_iter()
        .filter(|rate| ranges.iter().any(|(min, max)| (min..=max).contains(&rate)))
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
            let ranges = d.supported_input_configs().into_iter().flatten();
            Some(json!({
                // Two inputs can share a name, as the two of a webcam do. Their id tells them apart
                // and is the same the next time, unless one with no serial number changes port.
                "id": id.to_string(), "name": d.description().ok()?.name(),
                "channels": c.channels(), "rate": c.sample_rate(),
                "rates": offered(ranges.map(|r| (r.min_sample_rate(), r.max_sample_rate()))),
                "default": Some(&id) == default.as_ref(),
            }))
        })
        .collect();
    say(json!({ "event": "devices", "devices": devices }));
    Ok(())
}

// What the audio thread hands over. It never waits nor asks for memory: with no room it only
// counts what it drops.
struct Inlet {
    samples: rtrb::Producer<f32>,
    dropped: Arc<AtomicU64>,
    channels: usize,
}

impl Inlet {
    fn take<T: Sample>(&mut self, data: &[T])
    where
        f32: FromSample<T>,
    {
        match self.samples.write_chunk_uninit(data.len()) {
            Ok(chunk) => {
                chunk.fill_from_iter(data.iter().map(|s| f32::from_sample(*s)));
            }
            Err(_) => {
                let frames = (data.len() / self.channels) as u64;
                self.dropped.fetch_add(frames, Ordering::Relaxed);
            }
        }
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
    device.build_input_stream(
        config,
        move |data: &[T], _: &_| inlet.take(data),
        move |e| {
            let _ = broken.send(e.to_string());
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

    // What has come since the last time, and how many frames were lost after it.
    fn take_in(&mut self, block: &[f32], lost: u64) {
        let mut from = 0;
        if let Some((mut wait, target)) = self.waiting.take() {
            let Some(at) = wait.hear(block) else {
                wait.lose(lost);
                self.waiting = Some((wait, target));
                return;
            };
            from = at;
            self.begin(&target, Some(wait));
        }
        self.write(|t| t.push(&block[from..]));
        self.write(|t| t.lose(lost));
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
            Ok((_, s)) => say(json!({
                "event": "stopped", "why": why, "path": path, "rate": self.rate, "frames": s.frames,
                "bits": s.bits, "peak": s.peak, "clips": s.clips, "lost": s.lost,
            })),
            Err(e) => fail("write", e),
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

fn run(
    mut session: Session,
    mut samples: rtrb::Consumer<f32>,
    dropped: Arc<AtomicU64>,
    words: Receiver<Word>,
    broken: Receiver<String>,
) {
    let mut synced = Instant::now();
    let mut block = Vec::new();
    loop {
        thread::sleep(TICK);
        // Read before the samples: what is dropped after them belongs to the next round.
        let lost = dropped.swap(0, Ordering::Relaxed);
        let whole = samples.slots() / session.channels * session.channels;
        block.clear();
        if let Ok(chunk) = samples.read_chunk(whole) {
            let (a, b) = chunk.as_slices();
            block.extend_from_slice(a);
            block.extend_from_slice(b);
            chunk.commit_all();
        }
        session.take_in(&block, lost);
        if synced.elapsed() >= SYNC {
            synced = Instant::now();
            session.write(|t| t.sync());
        }
        let mut peaks = vec![0f32; session.channels];
        for frame in block.chunks_exact(session.channels) {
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
            session.stop("device");
            return fail("device", message);
        }
        loop {
            match words.try_recv() {
                Ok(Word::Order(order)) => session.obey(order),
                Ok(Word::Unread(message)) => fail("order", message),
                Ok(Word::End) | Err(TryRecvError::Disconnected) => return session.stop("closed"),
                Err(TryRecvError::Empty) => break,
            }
        }
    }
}

// On macOS asking for another rate changes it for the whole computer, and there it stays. With none
// asked for, the device is left at the one it has.
fn listen(id: &str, rate: Option<u32>) -> Result<(), String> {
    let id = id.parse().map_err(|e: cpal::Error| e.to_string())?;
    let device = cpal::default_host()
        .device_by_id(&id)
        .ok_or("no such device")?;
    let config = device.default_input_config().map_err(|e| e.to_string())?;
    let rate = rate.unwrap_or(config.sample_rate());
    let channels = config.channels() as usize;
    let (samples, consumer) = rtrb::RingBuffer::new(rate as usize * channels * BUFFER_SEC);
    let dropped = Arc::new(AtomicU64::new(0));
    let inlet = Inlet {
        samples,
        dropped: dropped.clone(),
        channels,
    };
    let (tx, broken) = channel();
    let format = config.sample_format();
    let config = cpal::StreamConfig {
        sample_rate: rate,
        ..config.into()
    };
    let stream = match format {
        SampleFormat::F32 => open::<f32>(&device, config, inlet, tx),
        SampleFormat::I32 => open::<i32>(&device, config, inlet, tx),
        SampleFormat::I16 => open::<i16>(&device, config, inlet, tx),
        other => return Err(format!("unknown sample format {other}")),
    }
    .map_err(|e| e.to_string())?;
    stream.play().map_err(|e| e.to_string())?;
    say(
        json!({ "event": "listening", "device": id.to_string(), "channels": channels, "rate": rate }),
    );
    run(
        Session::new(rate, channels),
        consumer,
        dropped,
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
    let dropped = Arc::new(AtomicU64::new(0));
    let mut inlet = Inlet {
        samples,
        dropped: dropped.clone(),
        channels,
    };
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
            inlet.take(&block);
        }
    });
    say(json!({ "event": "listening", "device": "pretend", "channels": channels, "rate": rate }));
    run(
        Session::new(rate, channels),
        consumer,
        dropped,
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
        s.take_in(&[0.0; 3 * CHANNELS], 0);
        assert!(!std::path::Path::new(&path).exists());
        s.take_in(&[0.0, 0.0, 0.5, 0.5, 0.0, 0.0], 0);
        // Once it has begun, silence is recorded too.
        s.take_in(&[0.0; 2 * CHANNELS], 0);
        s.obey(Order::Stop);
        assert_eq!(frames_of(&path), 8);
    }

    #[test]
    fn leaves_no_file_when_it_is_stopped_before_it_sounds() {
        let folder = Folder::new("silent");
        let path = folder.path("a.wav");
        let mut s = session();
        s.obey(record(path.clone(), None, true));
        s.take_in(&[0.0; CHANNELS], 0);
        s.obey(Order::Stop);
        s.take_in(&[0.5; CHANNELS], 0);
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
        s.take_in(&[0.5; CHANNELS], 0);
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

    #[test]
    fn offers_the_rates_for_music_that_the_device_admits() {
        assert_eq!(
            offered([(8_000, 8_000), (48_000, 48_000), (44_100, 44_100)]),
            [44_100, 48_000]
        );
        assert_eq!(
            offered([(44_100, 96_000)]),
            [44_100, 48_000, 88_200, 96_000]
        );
        assert_eq!(offered([(16_000, 16_000)]), [0; 0]);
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
        s.take_in(&[0.0; 3 * CHANNELS], 0);
        s.take_in(&[0.5; CHANNELS], 0);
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
}
