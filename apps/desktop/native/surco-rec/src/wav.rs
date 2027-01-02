use std::io::{self, Seek, SeekFrom, Write};

// RIFF sizes are 32 bits. The room for the 64-bit ones is reserved from the start as a JUNK
// chunk, so a recording that outgrows 4 GB becomes RF64 by rewriting its header in place.
const HEADER: u64 = 80;
const DS64_BODY: u32 = 28;
const BYTES: u64 = 3;
const FULL_SCALE: f32 = 8_388_608.0;

pub fn to_i24(x: f32) -> i32 {
    (x * FULL_SCALE)
        .round()
        .clamp(-FULL_SCALE, FULL_SCALE - 1.0) as i32
}

pub struct Wav<W: Write + Seek> {
    out: W,
    rate: u32,
    frames: u64,
}

impl<W: Write + Seek> Wav<W> {
    pub fn new(out: W, rate: u32) -> io::Result<Self> {
        let mut wav = Wav {
            out,
            rate,
            frames: 0,
        };
        wav.out.write_all(&header(rate, 0))?;
        Ok(wav)
    }

    pub fn frames(&self) -> u64 {
        self.frames
    }

    pub fn write(&mut self, samples: &[i32]) -> io::Result<()> {
        let mut bytes = Vec::with_capacity(samples.len() * BYTES as usize);
        for s in samples {
            bytes.extend_from_slice(&s.to_le_bytes()[..3]);
        }
        self.out.write_all(&bytes)?;
        self.frames += samples.len() as u64 / 2;
        Ok(())
    }

    // Leaves on disk a file that opens with all that was written so far.
    pub fn sync(&mut self) -> io::Result<()> {
        self.out.seek(SeekFrom::Start(0))?;
        self.out.write_all(&header(self.rate, self.frames))?;
        self.out.seek(SeekFrom::End(0))?;
        self.out.flush()
    }

    pub fn finish(mut self) -> io::Result<W> {
        self.sync()?;
        Ok(self.out)
    }
}

// Stereo frames of 24 bits take 6 bytes, so the data never needs a padding byte.
fn header(rate: u32, frames: u64) -> Vec<u8> {
    let data = frames * 2 * BYTES;
    let riff = HEADER - 8 + data;
    let big = riff > u32::MAX as u64;
    let size = |n: u64| (if big { u32::MAX } else { n as u32 }).to_le_bytes();
    let mut h = Vec::with_capacity(HEADER as usize);
    h.extend_from_slice(if big { b"RF64" } else { b"RIFF" });
    h.extend_from_slice(&size(riff));
    h.extend_from_slice(b"WAVE");
    h.extend_from_slice(if big { b"ds64" } else { b"JUNK" });
    h.extend_from_slice(&DS64_BODY.to_le_bytes());
    for n in if big { [riff, data, frames] } else { [0; 3] } {
        h.extend_from_slice(&n.to_le_bytes());
    }
    h.extend_from_slice(&0u32.to_le_bytes());
    h.extend_from_slice(b"fmt ");
    h.extend_from_slice(&16u32.to_le_bytes());
    h.extend_from_slice(&1u16.to_le_bytes());
    h.extend_from_slice(&2u16.to_le_bytes());
    h.extend_from_slice(&rate.to_le_bytes());
    h.extend_from_slice(&(rate * 2 * BYTES as u32).to_le_bytes());
    h.extend_from_slice(&(2 * BYTES as u16).to_le_bytes());
    h.extend_from_slice(&24u16.to_le_bytes());
    h.extend_from_slice(b"data");
    h.extend_from_slice(&size(data));
    h
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn u32_at(b: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
    }

    #[test]
    fn every_24_bit_value_survives_the_trip_through_float() {
        for v in (-8_388_608..8_388_608)
            .step_by(97)
            .chain([-1, 0, 1, 8_388_607])
        {
            assert_eq!(to_i24(v as f32 / FULL_SCALE), v);
        }
    }

    #[test]
    fn what_goes_over_full_scale_stays_at_the_top_instead_of_wrapping_round() {
        assert_eq!(to_i24(1.0), 8_388_607);
        assert_eq!(to_i24(-1.5), -8_388_608);
    }

    #[test]
    fn a_recording_cut_short_opens_with_what_was_synced() {
        let mut wav = Wav::new(Cursor::new(Vec::new()), 48_000).unwrap();
        wav.write(&[1, -1, 2, -2]).unwrap();
        wav.sync().unwrap();
        wav.write(&[3, -3]).unwrap();
        let b = wav.out.get_ref().clone();
        assert_eq!(&b[..4], b"RIFF");
        assert_eq!(u32_at(&b, 76), 12);
        assert_eq!(b.len(), 80 + 18);
        assert_eq!(&b[80..86], &[1, 0, 0, 255, 255, 255]);
    }

    #[test]
    fn past_4_gb_the_sizes_move_to_the_64_bit_chunk() {
        let frames = 1_000_000_000;
        let h = header(48_000, frames);
        assert_eq!(h.len() as u64, HEADER);
        assert_eq!(&h[..4], b"RF64");
        assert_eq!(&h[12..16], b"ds64");
        assert_eq!(
            u64::from_le_bytes(h[28..36].try_into().unwrap()),
            frames * 6
        );
        assert_eq!(u32_at(&h, 76), u32::MAX);
    }
}
