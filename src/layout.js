// Primitive records: STRIDE (12) f32 each (the rooms.js recipes emit BOX, CYL and ELL; the field twin and the WGSL also know ARCH, STAIR, RING and ZONE). World is rock; records carve air or add rock, in order.
//  0 type  1 op (0 add rock, 1 carve air)  2 smooth-blend k (m)  3 axis (0 x,1 y,2 z)
//  4..6 centre  7 aux  8..10 size  11 aux2
// BOX   size=half extents, aux=corner round, aux2<0 (carve only) = air OUTSIDE the box, from the box centre height up (the hall's outer skin).
// CYL   size=(radius,-,half length) along axis, aux>0.5 keeps only y>=centre.y, aux2=edge round.
// ARCH  size=(outer R,inner r,half length): annular slab extruded along axis; aux/aux2 as CYL.
// ELL   size=radii.
// STAIR centre.y=base, centre.x/z=middle of run (rises toward +x), size.x=half run, size.z=half width,
//       aux=rise, aux2=step count (tread = 2*size.x/count).
// RING  a STAIR bent into an ellipse: steps counted along r = hypot(x, z*size.y) from the centre (centre.y = base); axis = radius of the run's middle, size.x = half run, size.z = half width (>= 9, wider than a wedge); 36 angular wedges, each (step, wedge) with its own height jitter, ~6% sunk; rise swells and shrinks slowly around the ring. One step (aux2 = 1) is a tall ring wall.
// ZONE  no geometry: ellipsoid (size=radii) where weathering is strongest (broken edges), 1 at centre -> 0 at rim.
export const STRIDE = 12;
export const BOX = 0, CYL = 1, ARCH = 2, ELL = 3, STAIR = 4, ZONE = 5, RING = 6, ADD = 0, CARVE = 1;
export const MAXP = 255; // the u8 prim id of the baked vertices
