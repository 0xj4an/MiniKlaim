# airports.csv

Points the plane ground rule (lib/runs/airportNear.ts, B114) measures against: one `lat,lng` per line.

- Source: OurAirports, `airports.csv` and `runways.csv` from https://davidmegginson.github.io/ourairports-data/, downloaded 2026-12-26. OurAirports data is in the public domain.
- Kept: small, medium and large airports with at least one open runway (30,473 airports). Points: each airport's reference point plus both ends of every open runway that has coordinates.
- Coordinates rounded to 3 decimals (about 110 m) and deduplicated: 64,824 points.

To refresh, download both files again and rebuild with the same filter. Update the date above.
