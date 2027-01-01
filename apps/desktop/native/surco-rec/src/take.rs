use crate::wav::{to_i24, Wav};
use serde::Serialize;
use std::collections::VecDeque;
use std::io::{self, Seek, Write};

// The last step of 24 bits. A converter that reaches it has run out of room.
const CLIP: f32 = 8_388_607.0 / 8_388_608.0;
// -50 dB. Measured on a mixer with a record on: about -100 dB with the needle up and -29 with the
// music. In between, the noise of the mixer does not start it and a quiet beginning does.
const SOUND: f32 = 0.003_162_277_7;

#[derive(Serialize, Debug, PartialEq)]
pub struct Summary {
    pub frames: u64,
    // How deep the samples really were, whatever the device calls itself.
    pub bits: u8,
    pub peak: f32,
    pub clips: u64,
    // Frames that are silence in the file because they never came.
    pub lost: u64,
    // Each can have left something out, known or not.
    pub overloads: u64,
}

// The channels of a pair, which counts from 0. A device with an odd last channel gives it to both
// sides.
#[derive(Clone, Copy)]
struct Sides {
    channels: usize,
    left: usize,
    right: usize,
}

impl Sides {
    fn new(channels: usize, pair: usize) -> io::Result<Self> {
        let left = pair * 2;
        if left >= channels {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "no such pair"));
        }
        let right = (left + 1).min(channels - 1);
        Ok(Sides {
            channels,
            left,
            right,
        })
    }

    fn of(self, interleaved: &[f32]) -> impl Iterator<Item = [f32; 2]> + '_ {
        interleaved
            .chunks_exact(self.channels)
            .map(move |frame| [frame[self.left], frame[self.right]])
    }
}

// A pair that is to be recorded once it sounds, and its last second.
pub struct Wait {
    sides: Sides,
    second: usize,
    before: VecDeque<[f32; 2]>,
}

impl Wait {
    pub fn new(rate: u32, channels: usize, pair: usize) -> io::Result<Self> {
        let second = rate as usize;
        Ok(Wait {
            sides: Sides::new(channels, pair)?,
            second,
            before: VecDeque::with_capacity(second),
        })
    }

    // Where in the block it begins to sound. All before that is kept here.
    pub fn hear(&mut self, interleaved: &[f32]) -> Option<usize> {
        for (n, frame) in self.sides.of(interleaved).enumerate() {
            if frame.iter().any(|x| x.abs() >= SOUND) {
                return Some(n * self.sides.channels);
            }
            if self.before.len() == self.second {
                self.before.pop_front();
            }
            self.before.push_back(frame);
        }
        None
    }

    // What came before a hole is not what comes before the music.
    pub fn lose(&mut self, frames: u64) {
        if frames > 0 {
            self.before.clear();
        }
    }
}

// One recording: a pair of channels out of all those of the device, into one stereo file.
pub struct Take<W: Write + Seek> {
    wav: Wav<W>,
    sides: Sides,
    paused: bool,
    used: i32,
    peak: f32,
    clips: u64,
    lost: u64,
    overloads: u64,
}

impl<W: Write + Seek> Take<W> {
    pub fn new(out: W, rate: u32, channels: usize, pair: usize) -> io::Result<Self> {
        Ok(Take {
            sides: Sides::new(channels, pair)?,
            wav: Wav::new(out, rate)?,
            paused: false,
            used: 0,
            peak: 0.0,
            clips: 0,
            lost: 0,
            overloads: 0,
        })
    }

    pub fn pause(&mut self, paused: bool) {
        self.paused = paused;
    }

    pub fn frames(&self) -> u64 {
        self.wav.frames()
    }

    pub fn clips(&self) -> u64 {
        self.clips
    }

    pub fn push(&mut self, interleaved: &[f32]) -> io::Result<()> {
        if self.paused {
            return Ok(());
        }
        self.put(self.sides.of(interleaved))
    }

    // What came before the sound it was waiting for.
    pub fn lead(&mut self, wait: &Wait) -> io::Result<()> {
        self.put(wait.before.iter().copied())
    }

    fn put(&mut self, pairs: impl Iterator<Item = [f32; 2]>) -> io::Result<()> {
        let mut out = Vec::with_capacity(pairs.size_hint().0 * 2);
        for x in pairs.flatten() {
            let v = to_i24(x);
            self.used |= v;
            self.peak = self.peak.max(x.abs());
            self.clips += (x.abs() >= CLIP) as u64;
            out.push(v);
        }
        self.wav.write(&out)
    }

    // What could not be taken in time goes in as silence, so nothing after it moves.
    pub fn lose(&mut self, frames: u64) -> io::Result<()> {
        if self.paused || frames == 0 {
            return Ok(());
        }
        self.lost += frames;
        self.wav.write(&vec![0; frames as usize * 2])
    }

    // What was missing before it got here, and is in what was pushed as silence.
    pub fn missed(&mut self, frames: u64, overloads: u64) {
        if !self.paused {
            self.lost += frames;
            self.overloads += overloads;
        }
    }

    pub fn sync(&mut self) -> io::Result<()> {
        self.wav.sync()
    }

    pub fn finish(self) -> io::Result<(W, Summary)> {
        let summary = Summary {
            frames: self.wav.frames(),
            bits: 24 - self.used.trailing_zeros().min(24) as u8,
            peak: self.peak,
            clips: self.clips,
            lost: self.lost,
            overloads: self.overloads,
        };
        Ok((self.wav.finish()?, summary))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn take(channels: usize, pair: usize) -> Take<Cursor<Vec<u8>>> {
        Take::new(Cursor::new(Vec::new()), 48_000, channels, pair).unwrap()
    }

    fn samples(bytes: &[u8]) -> Vec<i32> {
        bytes[80..]
            .chunks_exact(3)
            .map(|b| i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8)
            .collect()
    }

    const STEP: f32 = 1.0 / 8_388_608.0;

    #[test]
    fn records_the_chosen_pair_of_a_mixer_and_none_of_the_others() {
        let mut t = take(12, 5);
        let frame: Vec<f32> = (0..12).map(|c| (c + 1) as f32 * STEP).collect();
        t.push(&frame).unwrap();
        let (out, _) = t.finish().unwrap();
        assert_eq!(samples(&out.into_inner()), [11, 12]);
    }

    #[test]
    fn a_single_channel_goes_to_both_sides() {
        let mut t = take(1, 0);
        t.push(&[5.0 * STEP]).unwrap();
        let (out, _) = t.finish().unwrap();
        assert_eq!(samples(&out.into_inner()), [5, 5]);
    }

    #[test]
    fn a_pair_the_device_does_not_have_is_refused() {
        assert!(Take::new(Cursor::new(Vec::new()), 48_000, 2, 1).is_err());
    }

    #[test]
    fn tells_16_bits_dressed_as_24_from_real_24() {
        let mut sixteen = take(2, 0);
        sixteen.push(&[3.0 / 32_768.0, -7.0 / 32_768.0]).unwrap();
        assert_eq!(sixteen.finish().unwrap().1.bits, 16);
        let mut full = take(2, 0);
        full.push(&[3.0 * STEP, 0.5]).unwrap();
        assert_eq!(full.finish().unwrap().1.bits, 24);
    }

    #[test]
    fn nothing_is_written_while_paused_and_the_file_goes_on_after() {
        let mut t = take(2, 0);
        t.push(&[STEP, STEP]).unwrap();
        t.pause(true);
        t.push(&[2.0 * STEP, 2.0 * STEP]).unwrap();
        t.lose(4).unwrap();
        t.pause(false);
        t.push(&[3.0 * STEP, 3.0 * STEP]).unwrap();
        let (out, summary) = t.finish().unwrap();
        assert_eq!(samples(&out.into_inner()), [1, 1, 3, 3]);
        assert_eq!(summary.lost, 0);
    }

    #[test]
    fn what_was_lost_is_told_and_keeps_its_length() {
        let mut t = take(2, 0);
        t.push(&[STEP, STEP]).unwrap();
        t.lose(2).unwrap();
        t.push(&[STEP, STEP]).unwrap();
        let (_, summary) = t.finish().unwrap();
        assert_eq!((summary.frames, summary.lost), (4, 2));
    }

    #[test]
    fn counts_the_samples_that_touch_the_top() {
        let mut t = take(2, 0);
        t.push(&[1.0, 0.5, -1.0, 0.99]).unwrap();
        let (_, summary) = t.finish().unwrap();
        assert_eq!((summary.clips, summary.peak), (2, 1.0));
    }

    // A second of four samples, each with a value of its own that says when it came.
    const RATE: u32 = 4;
    const LOUD: f32 = 0.5;

    fn wait() -> Wait {
        Wait::new(RATE, 4, 1).unwrap()
    }

    // Frames of four channels with these samples on the second pair.
    fn frames(pairs: &[f32]) -> Vec<f32> {
        pairs.iter().flat_map(|x| [LOUD, LOUD, *x, 0.0]).collect()
    }

    fn recorded(wait: &Wait, block: &[f32], at: usize) -> Vec<i32> {
        let mut t = take(4, 1);
        t.lead(wait).unwrap();
        t.push(&block[at..]).unwrap();
        let (out, _) = t.finish().unwrap();
        samples(&out.into_inner()).into_iter().step_by(2).collect()
    }

    #[test]
    fn starts_a_second_before_the_first_loud_sample() {
        let mut w = wait();
        assert_eq!(w.hear(&frames(&[1.0, 2.0, 3.0].map(|n| n * STEP))), None);
        let block = frames(&[4.0 * STEP, 5.0 * STEP, LOUD, 6.0 * STEP]);
        let at = w.hear(&block).unwrap();
        assert_eq!(recorded(&w, &block, at), [2, 3, 4, 5, to_i24(LOUD), 6]);
    }

    #[test]
    fn starts_with_what_there_was_when_it_sounds_before_a_second() {
        let mut w = wait();
        let block = frames(&[STEP, -LOUD]);
        let at = w.hear(&block).unwrap();
        assert_eq!(recorded(&w, &block, at), [1, to_i24(-LOUD)]);
    }

    #[test]
    fn hears_only_its_own_pair_and_either_side_of_it() {
        let mut w = wait();
        assert_eq!(w.hear(&[LOUD, LOUD, 0.0, 0.0]), None);
        assert_eq!(w.hear(&[0.0, 0.0, 0.0, LOUD]), Some(0));
    }

    // -50 dB, between the -100 of a needle that is up and the -29 of the music.
    #[test]
    fn a_hum_is_not_sound_yet() {
        assert_eq!(wait().hear(&frames(&[0.0031])), None);
        assert_eq!(wait().hear(&frames(&[0.0032])), Some(0));
    }

    // Joined, what came before and after a hole would be a cut nobody is told of.
    #[test]
    fn starts_after_what_was_lost_while_waiting() {
        let mut w = wait();
        w.hear(&frames(&[STEP, STEP]));
        w.lose(3);
        w.hear(&frames(&[2.0 * STEP]));
        let block = frames(&[LOUD]);
        let at = w.hear(&block).unwrap();
        assert_eq!(recorded(&w, &block, at), [2, to_i24(LOUD)]);
    }

    #[test]
    fn cannot_wait_for_a_pair_the_device_does_not_have() {
        assert!(Wait::new(RATE, 4, 2).is_err());
    }
}
