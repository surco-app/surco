use crate::wav::{to_i24, Wav};
use serde::Serialize;
use std::io::{self, Seek, Write};

// The last step of 24 bits. A converter that reaches it has run out of room.
const CLIP: f32 = 8_388_607.0 / 8_388_608.0;

#[derive(Serialize, Debug, PartialEq)]
pub struct Summary {
    pub frames: u64,
    // How deep the samples really were, whatever the device calls itself.
    pub bits: u8,
    pub peak: f32,
    pub clips: u64,
    pub lost: u64,
}

// One recording: a pair of channels out of all those of the device, into one stereo file.
pub struct Take<W: Write + Seek> {
    wav: Wav<W>,
    channels: usize,
    left: usize,
    right: usize,
    paused: bool,
    used: i32,
    peak: f32,
    clips: u64,
    lost: u64,
}

impl<W: Write + Seek> Take<W> {
    // `pair` counts from 0. A device with an odd last channel records it on both sides.
    pub fn new(out: W, rate: u32, channels: usize, pair: usize) -> io::Result<Self> {
        let left = pair * 2;
        if left >= channels {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "no such pair"));
        }
        Ok(Take {
            wav: Wav::new(out, rate)?,
            channels,
            left,
            right: (left + 1).min(channels - 1),
            paused: false,
            used: 0,
            peak: 0.0,
            clips: 0,
            lost: 0,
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
        let mut out = Vec::with_capacity(interleaved.len() / self.channels * 2);
        for frame in interleaved.chunks_exact(self.channels) {
            for x in [frame[self.left], frame[self.right]] {
                let v = to_i24(x);
                self.used |= v;
                self.peak = self.peak.max(x.abs());
                self.clips += (x.abs() >= CLIP) as u64;
                out.push(v);
            }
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
}
