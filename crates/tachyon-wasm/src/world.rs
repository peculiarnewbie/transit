pub fn view_km(lat: f64, zoom: Option<f64>) -> f64 {
    let z = zoom.unwrap_or(10.0);
    754.7 * 156.543 * lat.to_radians().cos().max(0.05) / 2f64.powf(z)
}
