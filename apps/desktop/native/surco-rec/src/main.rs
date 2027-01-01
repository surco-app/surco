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
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender, TryRecvError};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use take::Take;

const TICK: Duration = Duration::from_millis(50);
const SYNC: Duration = Duration::from_secs(1);
// What the disk may take to answer before anything is lost.
const BUFFER_SEC: usize = 10;

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "lowercase")]
enum Order {
    Record { path: String, pair: usize },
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

struct Session {
    rate: u32,
    channels: usize,
    take: Option<(Take<BufWriter<File>>, String)>,
}

impl Session {
    fn start(&mut self, path: String, pair: usize) {
        if self.take.is_some() {
            return fail("busy", "already recording");
        }
        // Never over a file that is there: it may be another recording.
        let opened = OpenOptions::new().write(true).create_new(true).open(&path);
        match opened.and_then(|f| Take::new(BufWriter::new(f), self.rate, self.channels, pair)) {
            Ok(take) => {
                self.take = Some((take, path.clone()));
                say(json!({ "event": "recording", "path": path, "rate": self.rate }));
            }
            Err(e) => fail("write", e),
        }
    }

    fn stop(&mut self, why: &str) {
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
            Order::Record { path, pair } => self.start(path, pair),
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
        session.write(|t| t.push(&block));
        session.write(|t| t.lose(lost));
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

fn listen(id: &str) -> Result<(), String> {
    let id = id.parse().map_err(|e: cpal::Error| e.to_string())?;
    let device = cpal::default_host()
        .device_by_id(&id)
        .ok_or("no such device")?;
    let config = device.default_input_config().map_err(|e| e.to_string())?;
    let (rate, channels) = (config.sample_rate(), config.channels() as usize);
    let (samples, consumer) = rtrb::RingBuffer::new(rate as usize * channels * BUFFER_SEC);
    let dropped = Arc::new(AtomicU64::new(0));
    let inlet = Inlet {
        samples,
        dropped: dropped.clone(),
        channels,
    };
    let (tx, broken) = channel();
    let format = config.sample_format();
    let config = config.into();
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
        Session {
            rate,
            channels,
            take: None,
        },
        consumer,
        dropped,
        orders(),
        broken,
    );
    Ok(())
}

// A 12-channel mixer that is not there, with a 24-bit tone on 11/12, so that everything but
// the driver can be tried with no device and no permission.
fn pretend() -> Result<(), String> {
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
                let x = (n as f64 * 440.0 * std::f64::consts::TAU / rate as f64).sin() * 0.5;
                block.extend((0..channels).map(|c| if c >= 10 { x as f32 } else { 0.0 }));
            }
            at = until;
            inlet.take(&block);
        }
    });
    say(json!({ "event": "listening", "device": "pretend", "channels": channels, "rate": rate }));
    run(
        Session {
            rate,
            channels,
            take: None,
        },
        consumer,
        dropped,
        orders(),
        broken,
    );
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let done = match args.as_slice() {
        ["list"] => list(),
        ["listen", "--device", id] => listen(id),
        ["pretend"] => pretend(),
        _ => Err("usage: surco-rec list | listen --device <id> | pretend".into()),
    };
    if let Err(message) = done {
        fail("open", message);
        std::process::exit(1);
    }
}
