use crate::body::{End, GroundStation, Link, Satellite, TrackedObject};
use crate::geom::Geo;
use crate::hazard::{Footprint, HazardView};
use crate::time::{Clock, Instant};
use crate::weather::{Forecast, Geomagnetic, Provenance, SpaceWeather, SunState};

#[derive(Clone, Debug)]
pub struct BodyView {
    pub name: String,
    pub subpoint: Geo,
    pub direction: crate::geom::Vec3,
    pub distance_au: f64,
    pub elongation_deg: f64,
}

#[derive(Clone, Debug)]
pub struct Figure {
    pub name: String,
    pub value: f64,
    pub unit: String,
    pub source: String,
    pub note: String,
    pub derived: bool,
}

#[derive(Clone, Debug, Default)]
pub struct OperatorFigures {
    pub figures: Vec<Figure>,
}

impl OperatorFigures {
    pub fn get(&self, name: &str) -> Option<&Figure> {
        self.figures.iter().find(|f| f.name == name)
    }

    pub fn value(&self, name: &str) -> Option<f64> {
        self.get(name).map(|f| f.value)
    }

    pub fn prefer(&self, name: &str, modelled: f64) -> (f64, Provenance) {
        match self.value(name) {
            Some(value) => (value, Provenance::Observed),
            None => (modelled, Provenance::Modelled),
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Config {
    pub altitude_scale: f64,
    pub elevation_mask_deg: f64,
    pub link_density: f64,
    pub fleet_provenance: Provenance,
}

#[derive(Clone, Debug)]
pub struct InstanceInfo {
    pub id: String,
    pub name: String,
    pub note: String,
}

pub struct Env<'a> {
    pub clock: Clock,
    pub instance: &'a InstanceInfo,
    pub config: Config,

    pub weather: SpaceWeather,
    pub forecast: Option<Forecast>,
    pub sun: SunState,
    pub geomagnetic: Geomagnetic,
    pub bodies: &'a [BodyView],

    pub fleet: &'a [Satellite],
    pub stations: &'a [GroundStation],
    pub links: &'a [Link],
    pub hazards: &'a [HazardView],
    pub catalogue: &'a [TrackedObject],

    pub operator: &'a OperatorFigures,
}

impl<'a> Env<'a> {

    pub fn satellite(&self, id: &str) -> Option<&'a Satellite> {
        self.fleet.iter().find(|s| s.id == id)
    }

    pub fn satellite_index(&self, id: &str) -> Option<usize> {
        self.fleet.iter().position(|s| s.id == id)
    }

    pub fn station(&self, id: &str) -> Option<&'a GroundStation> {
        self.stations.iter().find(|s| s.id == id)
    }

    pub fn hazard(&self, id: &str) -> Option<&'a HazardView> {
        self.hazards.iter().find(|h| h.id == id)
    }

    pub fn tracked(&self, id: &str) -> Option<&'a TrackedObject> {
        self.catalogue.iter().find(|t| t.id == id)
    }

    pub fn end_name(&self, end: End) -> &str {
        match end {
            End::Satellite(i) => self.fleet.get(i).map_or("?", |s| s.name.as_str()),
            End::Station(i) => self.stations.get(i).map_or("?", |s| s.name.as_str()),
        }
    }

    pub fn end_site(&self, end: End) -> Option<Geo> {
        match end {
            End::Satellite(i) => self.fleet.get(i).map(|s| s.state.geo),
            End::Station(i) => self.stations.get(i).map(|s| s.site),
        }
    }

    pub fn constellation(&self, name: &str) -> impl Iterator<Item = &'a Satellite> + '_ {
        let name = name.to_string();
        self.fleet.iter().filter(move |s| s.constellation == name)
    }

    pub fn tagged(&self, tag: &str) -> impl Iterator<Item = &'a Satellite> + '_ {
        let tag = tag.to_string();
        self.fleet.iter().filter(move |s| s.has_tag(&tag))
    }

    pub fn craft_in(&self, footprint: &Footprint) -> Vec<&'a Satellite> {
        self.fleet
            .iter()
            .filter(|craft| footprint.contains_craft(craft, self))
            .collect()
    }

    pub fn stations_in(&self, footprint: &Footprint) -> Vec<&'a GroundStation> {
        self.stations
            .iter()
            .filter(|station| footprint.contains_station(station, self))
            .collect()
    }

    pub fn links_touching(&self, end: End) -> impl Iterator<Item = &'a Link> + '_ {
        self.links.iter().filter(move |link| link.touches(end))
    }

    pub fn in_view(&self, station: &GroundStation) -> Vec<(&'a Satellite, f64)> {
        let gmst = self.clock.sim.gmst();
        let mut out: Vec<_> = self
            .fleet
            .iter()
            .map(|craft| (craft, craft.elevation_from(station.site, gmst)))
            .filter(|(_, elevation)| *elevation >= station.elevation_mask_deg)
            .collect();
        out.sort_by(|a, b| b.1.total_cmp(&a.1));
        out
    }

    pub fn nearest_station(&self, to: Geo) -> Option<(&'a GroundStation, f64)> {
        self.stations
            .iter()
            .map(|station| (station, station.site.range_to(to)))
            .min_by(|a, b| a.1.total_cmp(&b.1))
    }

    pub fn nearest_craft(&self, to: Geo) -> Option<(&'a Satellite, f64)> {
        self.fleet
            .iter()
            .map(|craft| (craft, craft.state.geo.range_to(to)))
            .min_by(|a, b| a.1.total_cmp(&b.1))
    }

    pub fn summary(&self) -> Summary {
        let total = self.links.len();
        let degraded = self.links.iter().filter(|l| l.degraded()).count();
        let capacity = if total > 0 {
            self.links.iter().map(|l| l.quality).sum::<f64>() / total as f64
        } else {
            0.0
        };
        let at_risk = self
            .fleet
            .iter()
            .filter(|s| s.health.status != crate::body::Status::Nominal)
            .count();
        let offline = self.stations.iter().filter(|s| !s.online).count();
        Summary {
            links: total,
            degraded,
            capacity,
            at_risk,
            offline,
            nav_error_m: self.nav_error_m(),
        }
    }

    pub fn nav_error_m(&self) -> Option<f64> {
        let gmst = self.clock.sim.gmst();
        let uere = user_range_error_m(self.weather.kp);
        let mut errors: Vec<f64> = Vec::new();
        for (at, station) in self.stations.iter().enumerate() {
            if !station.online {
                continue;
            }
            let site = station.site.to_ecef().0;
            let mut sightlines: Vec<crate::geom::Vec3> = Vec::new();
            for link in self.links_touching(End::Station(at)) {
                if !matches!(link.kind, crate::body::LinkKind::Navigation) {
                    continue;
                }
                let other = if link.a == End::Station(at) { link.b } else { link.a };
                let End::Satellite(craft) = other else {
                    continue;
                };
                if let Some(craft) = self.fleet.get(craft) {
                    sightlines.push(craft.state.position.to_ecef(gmst).0.sub(site));
                }
            }
            if let Some(pdop) = crate::geom::position_dilution(&sightlines) {
                errors.push(pdop * uere);
            }
        }
        if errors.is_empty() {
            return None;
        }
        Some(errors.iter().sum::<f64>() / errors.len() as f64)
    }

    pub fn weather_age_days(&self) -> f64 {
        self.weather.age_days(self.clock.sim)
    }

    pub fn now(&self) -> Instant {
        self.clock.sim
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Summary {
    pub links: usize,
    pub degraded: usize,
    pub capacity: f64,
    pub at_risk: usize,
    pub offline: usize,
    pub nav_error_m: Option<f64>,
}

pub fn user_range_error_m(kp: f64) -> f64 {
    const CLOCK_M: f64 = 1.1;
    const EPHEMERIS_M: f64 = 0.8;
    const TROPOSPHERE_M: f64 = 0.2;
    const MULTIPATH_M: f64 = 0.2;
    const RECEIVER_M: f64 = 0.1;
    let ionosphere = 7.0 * (1.0 + 0.15 * kp.clamp(0.0, 9.0));
    (CLOCK_M * CLOCK_M
        + EPHEMERIS_M * EPHEMERIS_M
        + TROPOSPHERE_M * TROPOSPHERE_M
        + MULTIPATH_M * MULTIPATH_M
        + RECEIVER_M * RECEIVER_M
        + ionosphere * ionosphere)
        .sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::body::{Band, Class, Health, LinkKind, State, Status, Subsystems};
    use crate::geom::{Ecef, Vec3, DEG};
    use crate::sat::{Orbit, SatelliteSpec};
    use crate::time::Clock;

    const EPOCH: Instant = Instant(0.0);
    const SITE: Geo = Geo::surface(45.0, 0.0);
    const RANGE_KM: f64 = 20_000.0;

    fn station() -> GroundStation {
        GroundStation {
            id: "gs".into(),
            name: "GS".into(),
            site: SITE,
            online: true,
            load: 0,
            capacity: 4,
            elevation_mask_deg: 10.0,
            antennas: Vec::new(),
            operator: None,
            tags: Vec::new(),
        }
    }

    fn craft(id: &str, elevation_deg: f64, azimuth_deg: f64) -> Satellite {
        let (e, a) = (elevation_deg * DEG, azimuth_deg * DEG);
        let direction = Vec3::new(a.sin() * e.cos(), a.cos() * e.cos(), e.sin());
        let ecef = Ecef(SITE.to_ecef().0.add(direction.scale(RANGE_KM)));
        let spec = SatelliteSpec::new(id, Orbit::Circular {
            altitude_km: 20_200.0,
            inclination_deg: 55.0,
            raan_deg: 0.0,
            phase_deg: 0.0,
        })
        .class(Class::Navigation);
        let elements = spec.orbit.to_elements(EPOCH).unwrap();
        Satellite {
            id: id.into(),
            name: id.into(),
            norad: None,
            intl_designator: None,
            constellation: "gnss".into(),
            plane: 0,
            slot: 0,
            operator: None,
            elements,
            state: State {
                position: ecef.to_teme(EPOCH.gmst()),
                velocity: Vec3::ZERO,
                geo: ecef.to_geo(),
                speed_kms: 3.87,
                radius_km: ecef.0.norm(),
                altitude_km: 20_200.0,
                eclipsed: false,
                beta_angle_deg: 0.0,
            },
            platform: spec.platform("navigation payload"),
            health: Health {
                health: 1.0,
                status: Status::Nominal,
                flags: Subsystems::NONE,
            },
            provenance: Provenance::Modelled,
            tags: Vec::new(),
        }
    }

    fn nav_link(at: usize) -> Link {
        Link {
            kind: LinkKind::Navigation,
            a: End::Satellite(at),
            b: End::Station(0),
            range_km: RANGE_KM,
            elevation_deg: Some(30.0),
            band: Band::L,
            quality: 1.0,
            attenuation_db: 0.0,
            latency_ms: 0.0,
        }
    }

    fn probe<'a>(
        instance: &'a InstanceInfo,
        operator: &'a OperatorFigures,
        fleet: &'a [Satellite],
        stations: &'a [GroundStation],
        links: &'a [Link],
    ) -> Env<'a> {
        Env {
            clock: Clock { sim: EPOCH, wall: EPOCH, elapsed_s: 0.0, dt_s: 0.0, rate: 1.0 },
            instance,
            config: Config {
                altitude_scale: 1.0,
                elevation_mask_deg: 10.0,
                link_density: 1.0,
                fleet_provenance: Provenance::Modelled,
            },
            weather: SpaceWeather {
                kp: 2.0,
                ap: 7.0,
                f107: 140.0,
                f107_mean: 140.0,
                sunspots: 60.0,
                flares_c: 0,
                flares_m: 0,
                flares_x: 0,
                measured_at: EPOCH,
                live: false,
            },
            forecast: None,
            sun: SunState {
                direction: Vec3::new(1.0, 0.0, 0.0),
                subsolar: Geo::surface(0.0, 0.0),
                declination_deg: 0.0,
                distance_au: 1.0,
            },
            geomagnetic: Geomagnetic { pole: Geo::surface(80.65, -72.68), kp: 2.0 },
            bodies: &[],
            fleet,
            stations,
            links,
            hazards: &[],
            catalogue: &[],
            operator,
        }
    }

    #[test]
    fn the_range_error_grows_with_geomagnetic_activity() {
        let quiet = user_range_error_m(0.0);
        let storm = user_range_error_m(9.0);
        assert!(quiet > 7.0 && quiet < 7.5, "{quiet}");
        assert!(storm > 16.0 && storm < 17.5, "{storm}");
        assert!(user_range_error_m(5.0) > user_range_error_m(2.0));
        assert_eq!(user_range_error_m(-3.0), quiet);
    }

    #[test]
    fn three_navigation_links_do_not_make_a_fix() {
        let instance = InstanceInfo { id: "t".into(), name: "t".into(), note: String::new() };
        let operator = OperatorFigures::default();
        let stations = vec![station()];
        let fleet: Vec<Satellite> = Vec::new();
        assert_eq!(probe(&instance, &operator, &fleet, &stations, &[]).nav_error_m(), None);

        let fleet = vec![
            craft("a", 90.0, 0.0),
            craft("b", 30.0, 0.0),
            craft("c", 30.0, 120.0),
        ];
        let links: Vec<Link> = (0..3).map(nav_link).collect();
        let env = probe(&instance, &operator, &fleet, &stations, &links);
        assert_eq!(env.nav_error_m(), None);
        assert_eq!(env.summary().nav_error_m, None);
    }

    #[test]
    fn four_spread_navigation_links_give_a_metre_figure() {
        let instance = InstanceInfo { id: "t".into(), name: "t".into(), note: String::new() };
        let operator = OperatorFigures::default();
        let stations = vec![station()];
        let fleet = vec![
            craft("a", 90.0, 0.0),
            craft("b", 30.0, 0.0),
            craft("c", 30.0, 120.0),
            craft("d", 30.0, 240.0),
        ];
        let links: Vec<Link> = (0..4).map(nav_link).collect();
        let env = probe(&instance, &operator, &fleet, &stations, &links);
        let error = env.nav_error_m().unwrap();
        let expected = (8.0 / 3.0) * user_range_error_m(2.0);
        assert!((error - expected).abs() < 1e-6, "{error} vs {expected}");
        assert!(error > 20.0 && error < 30.0, "{error}");
        assert_eq!(env.summary().nav_error_m, Some(error));
    }

    #[test]
    fn a_clustered_sky_reads_worse_than_a_spread_one() {
        let instance = InstanceInfo { id: "t".into(), name: "t".into(), note: String::new() };
        let operator = OperatorFigures::default();
        let stations = vec![station()];
        let links: Vec<Link> = (0..4).map(nav_link).collect();
        let spread = vec![
            craft("a", 90.0, 0.0),
            craft("b", 30.0, 0.0),
            craft("c", 30.0, 120.0),
            craft("d", 30.0, 240.0),
        ];
        let clustered = vec![
            craft("a", 80.0, 0.0),
            craft("b", 78.0, 20.0),
            craft("c", 75.0, 40.0),
            craft("d", 82.0, 60.0),
        ];
        let good = probe(&instance, &operator, &spread, &stations, &links)
            .nav_error_m()
            .unwrap();
        let bad = probe(&instance, &operator, &clustered, &stations, &links)
            .nav_error_m()
            .unwrap();
        assert!(bad > 100.0 * good, "{bad} vs {good}");
    }

    #[test]
    fn an_offline_station_contributes_nothing() {
        let instance = InstanceInfo { id: "t".into(), name: "t".into(), note: String::new() };
        let operator = OperatorFigures::default();
        let mut dark = station();
        dark.online = false;
        let stations = vec![dark];
        let fleet = vec![
            craft("a", 90.0, 0.0),
            craft("b", 30.0, 0.0),
            craft("c", 30.0, 120.0),
            craft("d", 30.0, 240.0),
        ];
        let links: Vec<Link> = (0..4).map(nav_link).collect();
        assert_eq!(
            probe(&instance, &operator, &fleet, &stations, &links).nav_error_m(),
            None
        );
    }
}
