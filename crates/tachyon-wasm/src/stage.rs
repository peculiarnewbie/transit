use std::ops::Sub;
use std::time::Duration;

#[derive(Clone, Copy)]
pub enum Stage {
    Expand, Typo, TypoPrefix, Sounds, Gather, Score, Shard, Merge, Search, Json, Parse, Write, Queue, MemoWord, MemoLast,
}
#[derive(Clone, Copy)]
pub struct Instant;
impl Instant {
    #[inline]
    pub fn now() -> Self { Self }
    #[inline]
    pub fn elapsed(&self) -> Duration { Duration::ZERO }
}
impl Sub for Instant {
    type Output = Duration;
    #[inline]
    fn sub(self, _rhs: Self) -> Duration { Duration::ZERO }
}
#[inline]
pub fn add(_s: Stage, _since: Instant) {}
#[inline]
pub fn add_nanos(_s: Stage, _ns: u64) {}
