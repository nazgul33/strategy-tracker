# Shared vision review: followups

## K1 (masking)
- The production image (linux/amd64) was not built end to end with `sharp`: `docker buildx build --platform linux/amd64` on the Apple-silicon build host runs `bun install` under emulation, which crashes (exit 139) with and without `sharp`. `sharp` alone was installed and run as the `bun` user in an emulated `linux/amd64` `oven/bun:1` container (`bun install --production --linker=hoisted`, then a JPEG encode and read): it works; the install adds only the glibc packages (about 19.5 MB of `node_modules/@img`). Before the first deploy, run `docker run --rm --platform linux/amd64 <image> bun -e "await require('sharp')({create:{width:2,height:2,channels:3,background:'#000'}}).jpeg().toBuffer()"` against the image `prod_helpers/build_and_push.sh` builds.
- A non-table screen with the account bar (holdings, order screen) has no sample: only `IMG_2103.PNG` has an account bar, and no sample shows it on a non-table screen. Add one when a sample is next collected.

## R2 (decisions, image rule, routes)
- Thread a transaction through MR's booking repos (`bucketRepo.saveState`, `fillRepo.insert`, `ledgerRepo.insert`, the order flip), as IB's `store` callback does, so the MR confirm is one transaction end to end; today only the flip, the decision and the keep are (a crash after the flip leaves the row confirmed with its decision and no fill).
- `applyCorrection` rebooks the fill before its flip-and-decisions transaction (see the known limit in `docs/agentic_dev/strategies/mr/capture-confirm.md`); building the decisions before the rebook would leave only a database failure in the window.
- The card (`VisionReviewEntry.tsx`, `changedFields`) still marks a null read date as changed when another field made the fill edited; align it with the server's rule in P1.
- Decisions moved by migration 0052 keep the old `fee_overridden` meaning (any `feeCents`, null included); the P1 summary may accept that or read them as before.

## V1 (VR reads, decisions, keep question, set-aside fills)
- An expired set-aside capture's image is released only at the next start-up or the next decision of its capture. A daily `sweepOrphans` was left out because it could race an intake that has not stored its image yet; if retention matters, make the sweep skip images younger than the intake's longest read.
- A bring back does not work the mark out again against what the run has now (it keeps the mark the drop cited).
- A read of another run answers 409 `vr-not-set-aside` on bring back, not 404.
- The projected set-aside day of a held run assumes the anchored schedule; a re-anchoring roll can start later, so such a drop may be listed a little short of its cycle.
