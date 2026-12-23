//! A reading represents the stored window ending at its observation timestamp.
//! Count intervals ending exactly on a boundary once, in the preceding period.
//! Do not invent sub-window data to divide a stored increment across periods.
pub(crate) struct Window {
    pub at: i64,
    pub slot: i64,
    pub step: i64,
    pub covered: i64,
    pub gaps: i64,
    pub area: f64,
    pub value: Option<f64>,
}

// Native area (increment or value-seconds), seconds, breaks, edges, observed windows.
type Bucket = (f64, i64, i64, i64, i64);
pub(crate) struct Fold<'a> {
    pub buckets: Vec<Bucket>,
    pub unassigned: (f64, i64),
    pub trend: Vec<(i64, Option<f64>, bool)>,
    pub windows: usize,
    cuts: &'a [i64],
    i: usize,
    cap: usize,
    stride: usize,
}

impl<'a> Fold<'a> {
    pub fn new(cuts: &'a [i64], cap: usize) -> Self {
        Self {
            buckets: vec![Bucket::default(); cuts.len() - 1],
            unassigned: (0., 0),
            trend: Vec::new(),
            windows: 0,
            cuts,
            i: 0,
            cap,
            stride: 1,
        }
    }

    pub fn push(&mut self, w: Window) -> Result<(), &'static str> {
        let last = self.trend.last().map(|r| r.0);
        if last.is_some_and(|t| w.at <= t)
            || w.covered < 0
            || w.step <= 0
            || w.at < self.cuts[0]
            || w.at > self.cuts[self.cuts.len() - 1]
            || !w.area.is_finite()
        {
            return Err("invalid observation");
        }
        while w.at > self.cuts[self.i + 1] {
            self.i += 1;
        }
        let b = &mut self.buckets[self.i];
        b.2 += w.gaps;
        b.4 += 1;
        if w.covered > 0 {
            let since = if w.gaps > 0 {
                w.slot - w.step
            } else {
                w.at - w.covered
            };
            if since >= self.cuts[self.i] {
                b.0 += w.area;
                b.1 += w.covered;
            } else {
                b.3 += 1;
                if since >= self.cuts[0] {
                    self.unassigned.0 += w.area;
                    self.unassigned.1 += w.covered;
                }
            }
        }
        // Limit only the plot. Never reduce the observations used for aggregation.
        let split = w.gaps != 0
            || w.covered == 0
            || w.value.is_none()
            || last.is_some_and(|t| t != w.at - w.covered);
        if self.windows % self.stride == 0 {
            self.trend.push((w.at, w.value, split));
        } else if let Some(r) = self.trend.last_mut() {
            *r = (w.at, w.value, split || r.2);
        }
        self.windows += 1;
        if self.trend.len() > self.cap {
            let mut shorter = Vec::with_capacity(self.cap);
            for part in self.trend.chunks(2) {
                let r = part[part.len() - 1];
                shorter.push((r.0, r.1, part[0].2 || r.2));
            }
            self.trend = shorter;
            self.stride *= 2;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn window(at: i64, covered: i64, area: f64) -> Window {
        Window {
            at,
            slot: at,
            step: 1,
            area,
            covered,
            value: Some(12.0),
            gaps: 0,
        }
    }
    #[test]
    fn cut_is_end_inclusive_and_restart_is_not_an_increment() {
        let mut a = Fold::new(&[0, 3600, 7200], 25);
        a.push(window(3600, 3600, 70.)).unwrap();
        a.push(Window {
            gaps: 1,
            ..window(3601, 0, 0.)
        })
        .unwrap();
        a.push(window(7200, 3599, 0.)).unwrap();
        assert_eq!(a.buckets, vec![(70., 3600, 0, 0, 1), (0., 3599, 1, 0, 2)]);
        assert!(a.trend[1].2);
    }
    #[test]
    fn whole_period_unknown_split_retained_once_boundary_from_outside_not_included() {
        let mut a = Fold::new(&[100, 160, 220], 8);
        a.push(window(103, 5, 23.)).unwrap();
        a.push(window(158, 55, 8.)).unwrap();
        a.push(window(163, 5, 2.)).unwrap();
        a.push(window(220, 57, 4.)).unwrap();
        assert_eq!(a.buckets, vec![(8., 55, 0, 1, 2), (4., 57, 0, 1, 2)]);
        assert_eq!(a.unassigned, (2., 5));
        assert_eq!(a.windows, 4);
    }
    #[test]
    fn trend_simplification_preserves_totals_gaps_and_last_reading() {
        let mut a = Fold::new(&[0, 100000], 200);
        for i in 1..=100000 {
            a.push(if i == 10002 {
                Window {
                    gaps: 1,
                    value: None,
                    ..window(i, 0, 0.)
                }
            } else {
                window(i, 1, 1.)
            })
            .unwrap();
        }
        assert!(a.trend.len() <= 200);
        assert_eq!(a.buckets, vec![(99999., 99999, 1, 0, 100000)]);
        assert_eq!(a.trend.last().unwrap().0, 100000);
        assert!(a.trend.iter().any(|r| r.2));
    }
    #[test]
    fn missing_not_zero_and_order_matters() {
        let mut a = Fold::new(&[0, 3600, 7200], 8);
        a.push(window(4000, 30, 0.)).unwrap();
        assert_eq!(a.buckets[0].1, 0);
        assert_eq!(a.buckets[1].1, 30);
        assert!(a.push(window(3999, 30, 1.)).is_err());
    }
}
