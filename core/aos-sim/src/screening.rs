use crate::body::TrackedObject;
use crate::geom::Vec3;
use crate::time::Instant;

#[derive(Clone, Copy, Debug)]
pub struct ScreeningParams {
    pub hours: f64,
    pub coarse_s: f64,
    pub pad_km: f64,
    pub keep_km: f64,
    pub alert_km: f64,
    pub tolerance_ms: f64,
}

impl Default for ScreeningParams {
    fn default() -> Self {
        Self {
            hours: 24.0,
            coarse_s: 90.0,
            pad_km: 50.0,
            keep_km: 120.0,
            alert_km: 10.0,
            tolerance_ms: 40.0,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Dip {
    pub mine: usize,
    pub other: usize,
    pub around: Instant,
    pub sampled_km: f64,
}

#[derive(Clone, Debug)]
pub struct Encounter {
    pub mine: String,
    pub mine_name: String,
    pub other: String,
    pub other_name: String,
    pub group: Option<String>,
    pub miss_km: f64,
    pub relative_speed_kms: f64,
    pub at: Instant,
    pub in_hours: f64,
    pub mine_age_days: f64,
    pub other_age_days: f64,
    pub alert: bool,
    pub probability: Option<f64>,
}

#[derive(Clone, Debug)]
pub struct ScreeningResult {
    pub encounters: Vec<Encounter>,
    pub pool: usize,
    pub pairs: usize,
    pub catalogue: usize,
    pub from: Instant,
    pub hours: f64,
    pub algorithm: String,
}

pub fn fit_minimum(a_km: f64, b_km: f64, c_km: f64, step_s: f64) -> (f64, f64, f64) {
    let vv = (a_km * a_km + c_km * c_km - 2.0 * b_km * b_km) / (2.0 * step_s * step_s);
    if !(vv > 0.0) || !vv.is_finite() {
        return (b_km, 0.0, 0.0);
    }
    let offset_s = (a_km * a_km - c_km * c_km) / (4.0 * step_s * vv);
    let mm = b_km * b_km - vv * offset_s * offset_s;
    (
        if mm > 0.0 { mm.sqrt() } else { 0.0 },
        if offset_s.abs() <= step_s { offset_s } else { 0.0 },
        vv.sqrt(),
    )
}

pub fn golden_section<F: FnMut(f64) -> f64>(
    centre_ms: f64,
    window_s: f64,
    tolerance_ms: f64,
    mut distance: F,
) -> (f64, f64) {
    const PHI: f64 = 0.618_033_988_749_894_8;
    let mut lo = centre_ms - window_s * 1000.0;
    let mut hi = centre_ms + window_s * 1000.0;
    let mut c = hi - PHI * (hi - lo);
    let mut e = lo + PHI * (hi - lo);
    let mut fc = distance(c);
    let mut fe = distance(e);
    while hi - lo > tolerance_ms {
        if fc < fe {
            hi = e;
            e = c;
            fe = fc;
            c = hi - PHI * (hi - lo);
            fc = distance(c);
        } else {
            lo = c;
            c = e;
            fc = fe;
            e = lo + PHI * (hi - lo);
            fe = distance(e);
        }
    }
    if fc < fe {
        (fc, c)
    } else {
        (fe, e)
    }
}

pub trait Screening: Send {
    fn name(&self) -> String {
        "default".into()
    }

    fn params(&self) -> ScreeningParams {
        ScreeningParams::default()
    }

    fn admits(&self, mine: &TrackedObject, other: &TrackedObject) -> bool {
        mine.bands_overlap(other, self.params().pad_km)
    }

    fn fit(&self, a_km: f64, b_km: f64, c_km: f64, step_s: f64) -> (f64, f64, f64) {
        fit_minimum(a_km, b_km, c_km, step_s)
    }

    fn worth_refining(&self, dip: &Dip, fitted_km: f64) -> bool {
        let _ = dip;
        fitted_km < self.params().keep_km
    }

    fn refine(
        &self,
        centre_ms: f64,
        window_s: f64,
        distance: &mut dyn FnMut(f64) -> f64,
    ) -> (f64, f64) {
        golden_section(centre_ms, window_s, self.params().tolerance_ms, |ms| distance(ms))
    }

    fn hard_body_m(&self) -> f64 {
        HARD_BODY_M
    }

    fn element_error(&self) -> ElementError {
        ElementError::default()
    }

    fn probability(&self, encounter: &Encounter) -> Option<f64> {
        let (along_km, across_km) = self
            .element_error()
            .combined_km(encounter.mine_age_days, encounter.other_age_days);
        Some(foster_probability(
            encounter.miss_km,
            along_km,
            across_km,
            self.hard_body_m(),
        ))
    }
}

#[derive(Debug, Default)]
pub struct DefaultScreening(pub ScreeningParams);

impl Screening for DefaultScreening {
    fn name(&self) -> String {
        "AOS default".into()
    }

    fn params(&self) -> ScreeningParams {
        self.0
    }
}

pub const HARD_BODY_M: f64 = 10.0;

#[derive(Clone, Copy, Debug)]
pub struct ElementError {
    pub at_epoch_km: f64,
    pub along_per_day_km: f64,
    pub cross_per_day_km: f64,
}

impl Default for ElementError {
    fn default() -> Self {
        Self { at_epoch_km: 1.0, along_per_day_km: 2.0, cross_per_day_km: 0.4 }
    }
}

impl ElementError {
    pub fn sigma_km(&self, age_days: f64) -> (f64, f64) {
        let age = age_days.max(0.0);
        (
            self.at_epoch_km.hypot(self.along_per_day_km * age),
            self.at_epoch_km.hypot(self.cross_per_day_km * age),
        )
    }

    pub fn combined_km(&self, mine_days: f64, other_days: f64) -> (f64, f64) {
        let mine = self.sigma_km(mine_days);
        let other = self.sigma_km(other_days);
        (mine.0.hypot(other.0), mine.1.hypot(other.1))
    }
}

pub fn foster_probability(
    miss_km: f64,
    sigma_along_km: f64,
    sigma_across_km: f64,
    radius_m: f64,
) -> f64 {
    let sa = sigma_along_km.max(1e-6);
    let sc = sigma_across_km.max(1e-6);
    let r = radius_m / 1000.0;
    if !(r > 0.0) || !miss_km.is_finite() {
        return 0.0;
    }
    let (nr, nt) = (32usize, 64usize);
    let mut total = 0.0;
    for i in 0..nr {
        let rho = r * (i as f64 + 0.5) / nr as f64;
        let d_rho = r / nr as f64;
        for j in 0..nt {
            let theta = core::f64::consts::TAU * (j as f64 + 0.5) / nt as f64;
            let x = miss_km + rho * theta.cos();
            let y = rho * theta.sin();
            let z = (x / sa).powi(2) + (y / sc).powi(2);
            let density = (-0.5 * z).exp() / (core::f64::consts::TAU * sa * sc);
            total += density * rho * d_rho * (core::f64::consts::TAU / nt as f64);
        }
    }
    total.clamp(0.0, 1.0)
}

pub fn relative_speed(a: Vec3, b: Vec3) -> f64 {
    a.sub(b).norm()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(miss_km: f64, mine_age_days: f64, other_age_days: f64) -> Encounter {
        Encounter {
            mine: "mine".into(),
            mine_name: "Mine".into(),
            other: "other".into(),
            other_name: "Other".into(),
            group: None,
            miss_km,
            relative_speed_kms: 14.0,
            at: Instant(0.0),
            in_hours: 1.0,
            mine_age_days,
            other_age_days,
            alert: miss_km <= 10.0,
            probability: None,
        }
    }

    fn relative(a: f64, b: f64) -> f64 {
        ((a - b) / b).abs()
    }

    #[test]
    fn element_error_grows_with_age() {
        let model = ElementError::default();
        assert_eq!(model.sigma_km(0.0), (1.0, 1.0));
        assert_eq!(model.sigma_km(-5.0), model.sigma_km(0.0));
        assert!(model.sigma_km(14.0).0 > model.sigma_km(7.0).0);
        assert!(model.sigma_km(7.0).0 > model.sigma_km(7.0).1);
        let pair = model.combined_km(0.0, 0.0);
        assert!(relative(pair.0, 2f64.sqrt()) < 1e-9);
        assert!(model.combined_km(0.0, 10.0).0 > model.combined_km(0.0, 1.0).0);
    }

    #[test]
    fn the_default_screening_reports_a_probability() {
        let screening = DefaultScreening(ScreeningParams::default());
        let pc = screening.probability(&at(0.5, 0.0, 0.0)).unwrap();
        assert!(pc > 0.0 && pc < 1.0, "{pc}");
        assert!(relative(pc, 2.348_505_148_82e-5) < 1e-9, "{pc}");
    }

    #[test]
    fn it_agrees_with_the_browser_figure() {
        let screening = DefaultScreening(ScreeningParams::default());
        let cases = [
            (at(1.0, 0.6, 1.4), 9.248_642_507_15e-6),
            (at(0.2, 3.0, 3.0), 2.630_423_473_21e-6),
            (at(10.0, 1.0, 1.0), 6.994_491_504_11e-8),
        ];
        for (encounter, expected) in cases {
            let pc = screening.probability(&encounter).unwrap();
            assert!(relative(pc, expected) < 1e-9, "{pc} vs {expected}");
        }
    }

    #[test]
    fn a_closer_pass_is_a_likelier_one() {
        let screening = DefaultScreening(ScreeningParams::default());
        let near = screening.probability(&at(0.2, 1.0, 1.0)).unwrap();
        let far = screening.probability(&at(2.0, 1.0, 1.0)).unwrap();
        assert!(near > far, "{near} vs {far}");
        assert!(screening.probability(&at(500.0, 1.0, 1.0)).unwrap() < 1e-12);
        assert_eq!(screening.probability(&at(f64::INFINITY, 0.0, 0.0)), Some(0.0));
    }

    #[test]
    fn a_point_target_cannot_be_hit() {
        assert_eq!(foster_probability(1.0, 1.0, 1.0, 0.0), 0.0);
        assert!(foster_probability(1.0, 1.0, 1.0, 40.0) > foster_probability(1.0, 1.0, 1.0, 5.0));
        assert_eq!(HARD_BODY_M, 10.0);
    }
}
