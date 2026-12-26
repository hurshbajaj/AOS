use aos_sim::algo::{Atmosphere, LinkBudget, Visibility};
use aos_sim::body::{Band, End, GroundStation, Link, Satellite};
use aos_sim::env::Env;
use aos_sim::geom::{clears_earth, Geo, DEG, EARTH_MEAN_KM};

pub struct Exponential;

impl Atmosphere for Exponential {
    fn name(&self) -> String {
        "exponential (AOS default)".into()
    }

    fn density_kg_m3(&self, altitude_km: f64, _at: Geo, env: &Env) -> f64 {
        const TABLE: [(f64, f64, f64); 9] = [
            (0.0, 1.225, 8.44),
            (100.0, 5.604e-7, 5.9),
            (150.0, 2.070e-9, 25.5),
            (200.0, 2.789e-10, 37.5),
            (300.0, 1.916e-11, 45.5),
            (400.0, 2.803e-12, 53.6),
            (600.0, 1.137e-13, 71.0),
            (800.0, 1.136e-14, 88.7),
            (1000.0, 3.561e-15, 124.6),
        ];
        let alt = altitude_km.max(0.0);
        let mut base = TABLE[0];
        for row in TABLE {
            if alt >= row.0 {
                base = row;
            }
        }
        let density = base.1 * (-(alt - base.0) / base.2).exp();
        let solar = (env.weather.f107_mean.max(60.0) / 150.0).powf(0.6);
        let storm = 1.0 + 0.012 * env.weather.ap.max(0.0);
        density * solar * storm
    }
}

pub struct Geometric;

impl LinkBudget for Geometric {
    fn name(&self) -> String {
        "ITU propagation (AOS default)".into()
    }

    fn margin_db(&self, link: &Link, hazard_db: f64, env: &Env) -> f64 {
        let (reference_km, clear_sky_db) = clear_sky(link.band);
        let spreading = link.free_space_loss_db() - link.band.path_loss_db(reference_km);
        clear_sky_db - spreading - propagation_db(link, env) - hazard_db
    }

    fn bands(&self) -> Vec<Band> {
        Vec::new()
    }
}

fn clear_sky(band: Band) -> (f64, f64) {
    match band {
        Band::Uhf => (2_000.0, 8.0),
        Band::L => (25_000.0, 8.0),
        Band::S => (2_500.0, 10.0),
        Band::C => (2_500.0, 11.0),
        Band::X => (2_500.0, 12.0),
        Band::Ku => (2_500.0, 13.0),
        Band::Ka => (2_500.0, 14.0),
        Band::Q => (2_500.0, 15.0),
        Band::V => (2_500.0, 16.0),
        Band::Optical => (6_000.0, 12.0),
        Band::Other(_) => (2_500.0, 10.0),
    }
}

pub fn propagation_db(link: &Link, env: &Env) -> f64 {
    let (Some(site), Some(elevation_deg)) = (ground_site(link, env), link.elevation_deg) else {
        return 0.0;
    };
    let ghz = link.band.centre_ghz();
    if ghz > 350.0 {
        return 0.0;
    }
    let elevation = elevation_deg.max(0.0);
    let mlat = env.geomagnetic.magnetic_latitude(site);
    let mlt = env.geomagnetic.magnetic_local_time(site, &env.sun);
    gaseous_db(ghz, site, elevation)
        + rain_db(ghz, site, elevation)
        + scintillation_db(
            ghz,
            elevation,
            mlat,
            mlt,
            env.weather.kp,
            env.weather.f107_mean,
            env.geomagnetic.oval_edge_deg(),
        )
}

fn ground_site(link: &Link, env: &Env) -> Option<Geo> {
    match (link.a, link.b) {
        (End::Station(at), _) | (_, End::Station(at)) => env.stations.get(at).map(|s| s.site),
        _ => None,
    }
}

pub fn slant_path_km(shell_km: f64, elevation_deg: f64) -> f64 {
    let re = EARTH_MEAN_KM;
    let sin = (elevation_deg * DEG).sin().clamp(0.0, 1.0);
    let top = re + shell_km.max(0.0);
    (top * top - re * re * (1.0 - sin * sin)).max(0.0).sqrt() - re * sin
}

pub fn oxygen_db_km(ghz: f64) -> f64 {
    const PEAKS: [(f64, f64); 6] = [
        (54.0, 2.192),
        (58.0, 12.59),
        (60.0, 15.0),
        (62.0, 14.28),
        (64.0, 6.819),
        (66.0, 1.908),
    ];
    let f = ghz.clamp(0.0, 120.0);
    if f <= 54.0 {
        let wing = 0.62 / ((54.0 - f).powf(1.16) + 0.83);
        return (7.2 / (f * f + 0.34) + wing) * f * f * 1e-3;
    }
    if f <= 60.0 {
        let (g54, g58, g60) = (PEAKS[0].1, PEAKS[1].1, PEAKS[2].1);
        return (g54.ln() / 24.0 * (f - 58.0) * (f - 60.0)
            - g58.ln() / 8.0 * (f - 54.0) * (f - 60.0)
            + g60.ln() / 12.0 * (f - 54.0) * (f - 58.0))
            .exp();
    }
    if f <= 62.0 {
        return PEAKS[2].1 + (PEAKS[3].1 - PEAKS[2].1) * (f - 60.0) / 2.0;
    }
    if f <= 66.0 {
        let (g62, g64, g66) = (PEAKS[3].1, PEAKS[4].1, PEAKS[5].1);
        return (g62.ln() / 8.0 * (f - 64.0) * (f - 66.0)
            - g64.ln() / 4.0 * (f - 62.0) * (f - 66.0)
            + g66.ln() / 8.0 * (f - 62.0) * (f - 64.0))
            .exp();
    }
    let resonance = 0.283 / ((f - 118.75).powi(2) + 2.91);
    let wing = 0.502 * (1.0 - 0.0163 * (f - 66.0)) / ((f - 66.0).powf(1.4346) + 1.15);
    (3.02e-4 + resonance + wing) * f * f * 1e-3
}

pub fn vapour_db_km(ghz: f64, density_g_m3: f64) -> f64 {
    const LINES: [(f64, f64, f64, bool); 9] = [
        (3.98, 22.235, 9.42, true),
        (11.96, 183.31, 11.14, false),
        (0.081, 321.226, 6.29, false),
        (3.66, 325.153, 9.22, false),
        (25.37, 380.0, 0.0, false),
        (17.4, 448.0, 0.0, false),
        (844.6, 557.0, 0.0, true),
        (290.0, 752.0, 0.0, true),
        (83_328.0, 1780.0, 0.0, true),
    ];
    let f = ghz.clamp(0.0, 350.0);
    let mut sum = 0.0;
    for (strength, centre, width, shaped) in LINES {
        let offset = f - centre;
        let shape = if shaped {
            1.0 + (offset / (f + centre)).powi(2)
        } else {
            1.0
        };
        sum += strength * shape / (offset * offset + width);
    }
    sum * f * f * density_g_m3.max(0.0) * 1e-4
}

pub fn vapour_height_km(ghz: f64) -> f64 {
    const SIGMA: f64 = 0.988_6;
    let f = ghz.clamp(0.0, 350.0);
    1.66 * (1.0
        + 1.39 * SIGMA / ((f - 22.235).powi(2) + 2.56 * SIGMA)
        + 3.37 * SIGMA / ((f - 183.31).powi(2) + 4.69 * SIGMA)
        + 1.58 * SIGMA / ((f - 325.1).powi(2) + 2.89 * SIGMA))
}

pub fn vapour_density_g_m3(latitude_deg: f64) -> f64 {
    2.5 + 17.0 * (latitude_deg.clamp(-90.0, 90.0) * DEG).cos().max(0.0).powi(3)
}

pub fn gaseous_db(ghz: f64, site: Geo, elevation_deg: f64) -> f64 {
    const DRY_HEIGHT_KM: f64 = 5.2;
    let dry = oxygen_db_km(ghz) * slant_path_km(DRY_HEIGHT_KM - site.alt_km, elevation_deg);
    let wet = vapour_db_km(ghz, vapour_density_g_m3(site.lat_deg))
        * slant_path_km(vapour_height_km(ghz) - site.alt_km, elevation_deg);
    dry + wet
}

pub fn rain_rate_mm_h(latitude_deg: f64) -> f64 {
    10.0 + 110.0 * (latitude_deg.clamp(-90.0, 90.0) * DEG).cos().max(0.0).powi(4)
}

pub fn rain_height_km(latitude_deg: f64) -> f64 {
    let lat = latitude_deg.abs().min(90.0);
    let isotherm = if lat <= 23.0 {
        5.0
    } else {
        (5.0 - 0.075 * (lat - 23.0)).max(0.6)
    };
    isotherm + 0.36
}

pub fn rain_coefficients(ghz: f64) -> (f64, f64) {
    const TABLE: [(f64, f64, f64, f64, f64); 18] = [
        (1.0, 0.000_025_9, 0.9691, 0.000_030_8, 0.8592),
        (2.0, 0.000_084_7, 1.0664, 0.000_099_8, 0.9490),
        (4.0, 0.000_107_1, 1.6009, 0.000_246_1, 1.2476),
        (6.0, 0.000_705_6, 1.5900, 0.000_487_8, 1.5728),
        (7.0, 0.001_915, 1.4810, 0.001_425, 1.4745),
        (8.0, 0.004_115, 1.3905, 0.003_450, 1.3797),
        (10.0, 0.012_17, 1.2571, 0.011_29, 1.2156),
        (12.0, 0.023_86, 1.1825, 0.024_55, 1.1216),
        (15.0, 0.044_81, 1.1233, 0.050_08, 1.0440),
        (20.0, 0.091_64, 1.0568, 0.096_11, 0.9847),
        (25.0, 0.157_1, 1.0000, 0.153_3, 0.9491),
        (30.0, 0.240_3, 0.9485, 0.229_1, 0.9129),
        (35.0, 0.337_4, 0.9040, 0.322_4, 0.8761),
        (40.0, 0.443_1, 0.8673, 0.427_4, 0.8421),
        (45.0, 0.552_1, 0.8355, 0.537_5, 0.8123),
        (50.0, 0.660_0, 0.8084, 0.647_2, 0.7871),
        (60.0, 0.860_6, 0.7656, 0.851_5, 0.7486),
        (70.0, 1.031_5, 0.7345, 1.025_3, 0.7215),
    ];
    let f = ghz.clamp(TABLE[0].0, TABLE[TABLE.len() - 1].0);
    let mut low = TABLE[0];
    let mut high = TABLE[TABLE.len() - 1];
    for pair in TABLE.windows(2) {
        if f >= pair[0].0 && f <= pair[1].0 {
            low = pair[0];
            high = pair[1];
            break;
        }
    }
    let span = high.0.log10() - low.0.log10();
    let t = if span > 0.0 {
        (f.log10() - low.0.log10()) / span
    } else {
        0.0
    };
    let blend = |a: f64, b: f64| a + (b - a) * t;
    let kh = 10f64.powf(blend(low.1.log10(), high.1.log10()));
    let kv = 10f64.powf(blend(low.3.log10(), high.3.log10()));
    let ah = blend(low.2, high.2);
    let av = blend(low.4, high.4);
    let k = (kh + kv) / 2.0;
    (k, (kh * ah + kv * av) / (2.0 * k))
}

pub fn rain_db(ghz: f64, site: Geo, elevation_deg: f64) -> f64 {
    const EXCEEDED_PERCENT: f64 = 5.0;
    let rate = rain_rate_mm_h(site.lat_deg);
    let shell = rain_height_km(site.lat_deg) - site.alt_km;
    if shell <= 0.0 || rate <= 0.0 {
        return 0.0;
    }
    let (k, alpha) = rain_coefficients(ghz);
    let specific = k * rate.powf(alpha);
    let slant = slant_path_km(shell, elevation_deg);
    let horizontal = slant * (elevation_deg * DEG).cos();
    let reduction = 1.0 / (1.0 + horizontal / (35.0 * (-0.015 * rate).exp()));
    let worst = specific * slant * reduction;
    if !(worst > 0.0) {
        return 0.0;
    }
    let exponent =
        -(0.655 + 0.033 * EXCEEDED_PERCENT.ln() - 0.045 * worst.ln());
    worst * (EXCEEDED_PERCENT / 0.01).powf(exponent)
}

pub fn scintillation_db(
    ghz: f64,
    elevation_deg: f64,
    magnetic_lat_deg: f64,
    magnetic_local_time_h: f64,
    kp: f64,
    f107_mean: f64,
    oval_edge_deg: f64,
) -> f64 {
    const SHELL_KM: f64 = 350.0;
    let mlat = magnetic_lat_deg.abs();
    let mut from_peak = (magnetic_local_time_h - 23.0).rem_euclid(24.0);
    if from_peak > 12.0 {
        from_peak -= 24.0;
    }
    let night = (1.0 - from_peak.abs() / 5.0).clamp(0.0, 1.0);
    let solar = (f107_mean / 150.0).clamp(0.3, 2.0);
    let equatorial = 0.9 * (-((mlat - 12.0) / 8.0).powi(2)).exp() * night * solar;
    let into_oval = ((mlat - oval_edge_deg + 5.0) / 5.0).clamp(0.0, 1.0);
    let beyond_oval = ((83.0 - mlat) / 5.0).clamp(0.0, 1.0);
    let auroral = 0.6 * (kp / 9.0).clamp(0.0, 1.0) * into_oval * beyond_oval;
    let obliquity = (slant_path_km(SHELL_KM, elevation_deg) / SHELL_KM).sqrt();
    let s4 = (equatorial.max(auroral) * obliquity * ghz.max(0.05).powf(-1.5)).clamp(0.0, 1.0);
    if s4 <= 0.0 {
        return 0.0;
    }
    0.5 * 27.5 * s4.powf(1.26)
}

pub struct LineOfSight;

impl Visibility for LineOfSight {
    fn name(&self) -> String {
        "line of sight (AOS default)".into()
    }

    fn can_see(&self, station: &GroundStation, craft: &Satellite, env: &Env) -> bool {
        let gmst = env.clock.sim.gmst();
        if craft.elevation_from(station.site, gmst) < station.elevation_mask_deg {
            return false;
        }
        clears_earth(
            station.site.to_ecef().0,
            craft.state.position.to_ecef(gmst).0,
            2.0,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use aos_sim::body::LinkKind;

    fn close(a: f64, b: f64, tolerance: f64) -> bool {
        (a - b).abs() <= tolerance
    }

    #[test]
    fn free_space_loss_matches_the_closed_form() {
        assert!(close(Band::S.path_loss_db(2_000.0), 165.32, 0.05));
        assert!(close(Band::Ka.path_loss_db(2_000.0), 188.0, 0.5));
        assert!(close(
            Band::S.path_loss_db(4_000.0) - Band::S.path_loss_db(2_000.0),
            6.02,
            0.01
        ));
    }

    #[test]
    fn oxygen_absorption_tracks_the_itu_curve() {
        assert!(close(oxygen_db_km(2.2), 0.0068, 0.0005));
        assert!(close(oxygen_db_km(30.0), 0.0209, 0.002));
        assert!(oxygen_db_km(60.0) > 14.0 && oxygen_db_km(60.0) < 16.0);
        assert!(oxygen_db_km(100.0) < 0.05);
    }

    #[test]
    fn water_vapour_peaks_on_its_line() {
        assert!(close(vapour_db_km(22.235, 7.5), 0.179, 0.01));
        assert!(vapour_db_km(22.235, 7.5) > vapour_db_km(18.0, 7.5));
        assert!(vapour_db_km(22.235, 7.5) > vapour_db_km(26.0, 7.5));
        assert!(vapour_db_km(2.2, 7.5) < 0.001);
        assert!(close(vapour_height_km(2.2), 1.666, 0.01));
    }

    #[test]
    fn the_slant_path_never_diverges() {
        assert!(close(slant_path_km(5.2, 90.0), 5.2, 1e-6));
        assert!(close(slant_path_km(5.2, 30.0), 10.4, 0.02));
        assert!(close(slant_path_km(5.2, 0.0), 257.5, 1.0));
        assert!(slant_path_km(5.2, 0.0).is_finite());
    }

    #[test]
    fn gaseous_loss_is_small_at_s_band_and_real_at_ka() {
        let site = Geo::surface(45.0, 0.0);
        assert!(gaseous_db(2.2, site, 30.0) < 0.1);
        let ka = gaseous_db(30.0, site, 30.0);
        assert!(ka > 0.3 && ka < 1.5, "{ka}");
        assert!(gaseous_db(30.0, site, 5.0) > ka * 3.0);
    }

    #[test]
    fn rain_coefficients_match_p838() {
        let (k, alpha) = rain_coefficients(20.0);
        assert!(close(k, 0.093_875, 1e-6), "{k}");
        assert!(close(alpha, 1.0199, 1e-3), "{alpha}");
        assert!(close(k * 20f64.powf(alpha), 1.99, 0.05));
    }

    #[test]
    fn rain_fade_grows_with_frequency_and_falls_with_elevation() {
        let site = Geo::surface(45.0, 0.0);
        assert!(rain_db(2.2, site, 30.0) < 0.01);
        let ka = rain_db(30.0, site, 30.0);
        assert!(ka > 0.5 && ka < 5.0, "{ka}");
        assert!(rain_db(30.0, site, 10.0) > ka);
        assert!(rain_db(30.0, Geo::surface(0.0, 0.0), 30.0) > ka);
        assert!(rain_db(30.0, Geo::surface(78.0, 0.0), 30.0) < ka);
    }

    #[test]
    fn scintillation_follows_latitude_activity_and_frequency() {
        let equator = scintillation_db(1.5, 45.0, 12.0, 23.0, 2.0, 150.0, 63.0);
        assert!(equator > 3.0 && equator < 9.0, "{equator}");
        assert!(scintillation_db(1.5, 45.0, 45.0, 23.0, 2.0, 150.0, 63.0) < 0.1);
        assert!(scintillation_db(1.5, 45.0, 12.0, 12.0, 2.0, 150.0, 63.0) < equator);
        assert!(scintillation_db(30.0, 45.0, 12.0, 23.0, 2.0, 150.0, 63.0) < 0.05);
        let quiet = scintillation_db(1.5, 45.0, 70.0, 23.0, 1.0, 150.0, 65.0);
        let storm = scintillation_db(1.5, 45.0, 70.0, 23.0, 8.0, 150.0, 51.0);
        assert!(storm > quiet, "{storm} vs {quiet}");
    }

    #[test]
    fn the_margin_falls_away_with_range() {
        let budget = Geometric;
        let link = |range_km: f64| Link {
            kind: LinkKind::Feeder,
            a: End::Satellite(0),
            b: End::Station(0),
            range_km,
            elevation_deg: Some(40.0),
            band: Band::Ka,
            quality: 1.0,
            attenuation_db: 0.0,
            latency_ms: 0.0,
        };
        let world = crate::world::World::new(aos_sim::env::InstanceInfo {
            id: "test".into(),
            name: "test".into(),
            note: String::new(),
        });
        let env = world.env();
        let near = budget.margin_db(&link(1_000.0), 0.0, &env);
        let far = budget.margin_db(&link(4_000.0), 0.0, &env);
        assert!(near > far);
        assert!(close(near - far, 12.04, 0.01), "{near} {far}");
        let hazarded = budget.margin_db(&link(1_000.0), 3.0, &env);
        assert!(close(near - hazarded, 3.0, 1e-9));
    }
}
