# Overlay measurement

Spec §7 asks for the overlay build to be measured on `5e-all` with a few hundred ops, on a
desktop and under a phone-class CPU throttle, before deciding whether to persist it.

**Verdict: don't persist it.** Applying 450 ops costs about 10 ms on a desktop, against a
56 ms index build it would sit inside, and the in-memory `OverlayCache` already means a
configuration is applied once per session. On a phone it is a few tens of milliseconds:
less than reading the sources from the cache already costs.

## Method

`scripts/measure-overlay.ts` (`npx tsx scripts/measure-overlay.ts <location> [runs]`):

- Loads `dragonglass-source-5e-all` read-only (its `sources-rework` branch, regenerated with
  `dragonglass.json` manifests), finding its sources the way the validation CLI does
  (`loadLocationFromDisk`): `srd` (5,448 elements) and `srd24` (3,362), 8,810 indexed. Part keys
  are filled in memory with `fillPartKeys`, for content converted before keys were written.
- Generates 450 ops in 4 layers: `set` on 25 classes' `name` and `hitDie`, `include` of a tag
  on those classes and on 120 spells, `set` on those spells' `text`, `set` on 80 keyed
  modifiers' `value` (`modifiers[<key>].value`), 40 item `delete`s and 40 feat `put`s. Every
  op carries a correct base; all 450 apply (no stale, orphan, invalid or rejected).
- Times each step 9 or 15 times after a warm-up and reports the median.

Machine: AMD Ryzen 7 5700G, Node 22.23.

## Desktop

Median of 15:

| Step | Time |
| --- | --- |
| `ContentIndex.build`, no patches | 56.3 ms |
| `ContentIndex.build`, with the 450-op overlay | 70.8 ms |
| `applyPatches` alone, validating patched entities | 9.6 ms |
| `applyPatches` alone, no validation | 7.2 ms |

The overlay adds about 15 ms to a build: the apply, plus validating each touched entity and
its unpatched self (to blame a patch only for errors it introduced). Reading, parsing and
key-filling the two sources is a further ~85 ms, which the overlay doesn't touch.

## Phone-class throttle

Run as:

```sh
systemd-run --user --scope -p CPUQuota=25% -p AllowedCPUs=0 \
  npx tsx scripts/measure-overlay.ts /path/to/dragonglass-source-5e-all 15
```

That pins the process to one core and gives it a quarter of that core's time. Median of 15:

| Step | Time |
| --- | --- |
| `ContentIndex.build`, no patches | 307 ms |
| `ContentIndex.build`, with the 450-op overlay | 394 ms |
| `applyPatches` alone, validating | 86 ms |
| `applyPatches` alone, no validation | 8.9 ms |

Read these with care. A CFS quota isn't a slower CPU: the process runs at full speed for
25 ms of every 100 ms period and then waits, so a step that fits in one slice (the 9 ms
apply without validation) shows no slowdown, and one that just misses (the 10 ms one) pays
a whole 75 ms wait. The builds, which span several periods, show the honest ratio, about
5.5×. A 20% quota gave 394 ms and 505 ms for the two builds.

A better phone estimate scales the desktop figures by that ratio, which is in line with a
mid-range phone's single-thread speed against this desktop: **about 50 ms for the overlay
and 300–400 ms for the whole index build**. The overlay is a small part of an index build
that the plugin already does once per configuration, and the `OverlayCache` keeps it from
being repeated, so a disk cache would save tens of milliseconds at the cost of an
invalidation problem. Not needed.
