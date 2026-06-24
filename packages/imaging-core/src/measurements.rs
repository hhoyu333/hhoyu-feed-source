// Measurements — length, angle, ROI area calculations in 3D

use napi_derive::napi;

use crate::types::*;

/// Calculate the 3D Euclidean distance between two points (in mm).
#[napi]
pub fn calculate_length(p0: Point3D, p1: Point3D) -> MeasurementResult {
    let dx = p1.x - p0.x;
    let dy = p1.y - p0.y;
    let dz = p1.z - p0.z;
    let value = (dx * dx + dy * dy + dz * dz).sqrt();

    MeasurementResult {
        measurement_type: MeasurementType::Length,
        value: (value * 100.0).round() / 100.0,
        unit: "mm".to_string(),
        points: vec![p0, p1],
    }
}

/// Calculate the angle formed by three points (p1 is the vertex), in degrees.
#[napi]
pub fn calculate_angle(p0: Point3D, p1: Point3D, p2: Point3D) -> MeasurementResult {
    let v1 = (p0.x - p1.x, p0.y - p1.y, p0.z - p1.z);
    let v2 = (p2.x - p1.x, p2.y - p1.y, p2.z - p1.z);

    let dot = v1.0 * v2.0 + v1.1 * v2.1 + v1.2 * v2.2;
    let mag1 = (v1.0 * v1.0 + v1.1 * v1.1 + v1.2 * v1.2).sqrt();
    let mag2 = (v2.0 * v2.0 + v2.1 * v2.1 + v2.2 * v2.2).sqrt();

    let cos_theta = (dot / (mag1 * mag2)).clamp(-1.0, 1.0);
    let value = cos_theta.acos().to_degrees();

    MeasurementResult {
        measurement_type: MeasurementType::Angle,
        value: (value * 10.0).round() / 10.0,
        unit: "°".to_string(),
        points: vec![p0, p1, p2],
    }
}

/// Calculate polygon area in 3D using Newell's method (for planar ROI).
#[napi]
pub fn calculate_roi_area(points: Vec<Point3D>) -> MeasurementResult {
    if points.len() < 3 {
        return MeasurementResult {
            measurement_type: MeasurementType::RoiArea,
            value: 0.0,
            unit: "mm²".to_string(),
            points,
        };
    }

    // Newell's method for polygon area in 3D
    let mut nx = 0.0f64;
    let mut ny = 0.0f64;
    let mut nz = 0.0f64;

    for i in 0..points.len() {
        let curr = &points[i];
        let next = &points[(i + 1) % points.len()];
        nx += (curr.y - next.y) * (curr.z + next.z);
        ny += (curr.z - next.z) * (curr.x + next.x);
        nz += (curr.x - next.x) * (curr.y + next.y);
    }

    let area = (nx * nx + ny * ny + nz * nz).sqrt() / 2.0;

    MeasurementResult {
        measurement_type: MeasurementType::RoiArea,
        value: (area * 100.0).round() / 100.0,
        unit: "mm²".to_string(),
        points,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_length() {
        let result = calculate_length(
            Point3D {
                x: 0.0,
                y: 0.0,
                z: 0.0,
            },
            Point3D {
                x: 3.0,
                y: 4.0,
                z: 0.0,
            },
        );
        assert_eq!(result.value, 5.0);
        assert_eq!(result.unit, "mm");
    }

    #[test]
    fn test_angle_right() {
        let result = calculate_angle(
            Point3D {
                x: 1.0,
                y: 0.0,
                z: 0.0,
            },
            Point3D {
                x: 0.0,
                y: 0.0,
                z: 0.0,
            },
            Point3D {
                x: 0.0,
                y: 1.0,
                z: 0.0,
            },
        );
        assert!((result.value - 90.0).abs() < 0.1);
    }

    #[test]
    fn test_roi_square() {
        let area = calculate_roi_area(vec![
            Point3D {
                x: 0.0,
                y: 0.0,
                z: 0.0,
            },
            Point3D {
                x: 10.0,
                y: 0.0,
                z: 0.0,
            },
            Point3D {
                x: 10.0,
                y: 10.0,
                z: 0.0,
            },
            Point3D {
                x: 0.0,
                y: 10.0,
                z: 0.0,
            },
        ]);
        assert!((area.value - 100.0).abs() < 1.0);
    }
}
