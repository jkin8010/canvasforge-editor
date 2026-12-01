# Refine Edge acceptance template (EDGE-REFINE-01)

This checklist is intentionally **not** a quality sign-off. The repository currently
contains only synthetic fixtures, so results must be labelled as synthetic. Real hair /
glass / low-contrast quality requires the AI matting provider (`MATTING-AI-01`).

For each sample, record:

| Sample | Source fixture | Backgrounds checked | Expected observations | Pass? |
| --- | --- | --- | --- | --- |
| Dark hair on light background | synthetic soft-gradient mask (`edge-refine`) | checkerboard, white, custom colour | partial-alpha hair edges retained; ROI outside identical; no white halo baked into RGB |  |
| Light fur on light background | synthetic soft-gradient mask | checkerboard, custom image | edge band does not erase already-low alpha pixels; confirm is one sub-history entry |  |
| Sheer fabric / feather | synthetic soft-gradient mask | checkerboard, black, white | semi-transparent alpha survives overlay/black-white preview; no document write before confirm |  |
| Glass / low contrast edge | synthetic soft-gradient mask | custom colour, custom image | local ROI preview only; if quality is insufficient, record "requires AI matting provider" |  |

Mechanical checks (automated in `tests/e2e/edge-refine.spec.ts`):
- Refine edge brush is only available when `guided-matting` capability exists.
- fg/bg strokes produce a local ROI preview; preview modes overlay/black-white/
  transparent are view-only.
- Cancel leaves the mask dirty flag and sub-history untouched.
- Confirm adds exactly one Mask Editor sub-history entry; Undo restores pixels.
- Every sampled pixel outside the stroke ROI is identical before/after.
