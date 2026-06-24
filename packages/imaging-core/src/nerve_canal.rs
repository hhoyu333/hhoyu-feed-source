// Nerve canal interpolation and distance calculation

use napi_derive::napi;

use crate::types::*;

/// Interpolate a smooth curve through manually placed canal points (Catmull-Rom spline).
#[napi]
pub fn interpolate_nerve_canal(
    points: Vec<NerveCanalPointData>,
    side: String,
) -> NerveCanalCurveData {
    let positions: Vec<Point3D> = points.iter().map(|p| p.position.clone()).collect();
    let interpolated = catmull_rom_spline(&positions, 10); // 10 sub-points per segment

    NerveCanalCurveData {
        side,
        points,
        interpolated_points: interpolated,
    }
}

/// Calculate shortest distance from a point to the nerve canal surface (mm).
/// Returns a warning if distance is below 2mm safety threshold.
#[napi]
pub fn distance_to_nerve_canal(
    point: Point3D,
    canal: NerveCanalCurveData,
    safety_threshold_mm: Option<f64>,
) -> DistanceResultData {
    let threshold = safety_threshold_mm.unwrap_or(2.0);
    let curve = &canal.interpolated_points;

    if curve.is_empty() {
        return DistanceResultData {
            distance: f64::INFINITY,
            closest_point: point.clone(),
            warning: false,
        };
    }

    let mut min_dist = f64::INFINITY;
    let mut closest = curve[0].clone();

    for cp in curve {
        let dx = point.x - cp.x;
        let dy = point.y - cp.y;
        let dz = point.z - cp.z;
        let dist = (dx * dx + dy * dy + dz * dz).sqrt();

        if dist < min_dist {
            min_dist = dist;
            closest = cp.clone();
        }
    }

    // Subtract the canal radius at the closest interpolated point.
    // Use average radius of the canal points as approximation.
    let avg_radius: f64 = if canal.points.is_empty() {
        0.0
    } else {
        canal.points.iter().map(|p| p.radius).sum::<f64>() / canal.points.len() as f64
    };

    let effective_distance = (min_dist - avg_radius).max(0.0);

    DistanceResultData {
        distance: (effective_distance * 100.0).round() / 100.0,
        closest_point: closest,
        warning: effective_distance < threshold,
    }
}

/// Catmull-Rom spline interpolation.
/// Returns `num_points` interpolated points between each pair of control points.
fn catmull_rom_spline(points: &[Point3D], num_points: usize) -> Vec<Point3D> {
    if points.len() < 2 {
        return points.to_vec();
    }

    let n = points.len();
    let mut result = vec![points[0].clone()];

    for i in 0..n - 1 {
        let p0 = if i == 0 { &points[0] } else { &points[i - 1] };
        let p1 = &points[i];
        let p2 = &points[i + 1];
        let p3 = if i + 2 < n {
            &points[i + 2]
        } else {
            &points[n - 1]
        };

        for j in 1..=num_points {
            let t = j as f64 / (num_points as f64 + 1.0);
            let t2 = t * t;
            let t3 = t2 * t;

            let x = 0.5
                * ((2.0 * p1.x)
                    + (-p0.x + p2.x) * t
                    + (2.0 * p0.x - 5.0 * p1.x + 4.0 * p2.x - p3.x) * t2
                    + (-p0.x + 3.0 * p1.x - 3.0 * p2.x + p3.x) * t3);
            let y = 0.5
                * ((2.0 * p1.y)
                    + (-p0.y + p2.y) * t
                    + (2.0 * p0.y - 5.0 * p1.y + 4.0 * p2.y - p3.y) * t2
                    + (-p0.y + 3.0 * p1.y - 3.0 * p2.y + p3.y) * t3);
            let z = 0.5
                * ((2.0 * p1.z)
                    + (-p0.z + p2.z) * t
                    + (2.0 * p0.z - 5.0 * p1.z + 4.0 * p2.z - p3.z) * t2
                    + (-p0.z + 3.0 * p1.z - 3.0 * p2.z + p3.z) * t3);

            result.push(Point3D { x, y, z });
        }

        result.push(points[i + 1].clone());
    }

    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_interpolate_straight_line() {
        let pts = vec![
            NerveCanalPointData {
                position: Point3D {
                    x: 0.0,
                    y: 0.0,
                    z: 0.0,
                },
                slice_index: 0,
                radius: 1.0,
            },
            NerveCanalPointData {
                position: Point3D {
                    x: 10.0,
                    y: 0.0,
                    z: 0.0,
                },
                slice_index: 10,
                radius: 1.0,
            },
        ];
        let curve = interpolate_nerve_canal(pts, "right".into());
        assert_eq!(curve.interpolated_points.len(), 12); // 2 original + 10 interpolated
    }

    #[test]
    fn test_distance_warning() {
        let canal_points = vec![NerveCanalPointData {
            position: Point3D {
                x: 0.0,
                y: 0.0,
                z: 0.0,
            },
            slice_index: 0,
            radius: 1.0,
        }];
        let canal = interpolate_nerve_canal(canal_points.clone(), "right".into());

        // Point very close to canal → warning
        let result = distance_to_nerve_canal(
            Point3D {
                x: 0.5,
                y: 0.0,
                z: 0.0,
            },
            canal,
            Some(2.0),
        );
        // distance from (0.5,0,0) to (0,0,0) = 0.5, minus radius 1.0 = 0
        assert_eq!(result.distance, 0.0);
        assert!(result.warning);
    }
}
