# Overlay measurement

Spec §7 asks for the overlay build to be measured on `5e-all` with a few hundred ops, on a
desktop and under a phone-class CPU throttle, before deciding whether to persist it.

**Verdict: don't persist it.** Applying 450 ops costs about 11 ms on a desktop, against a
67 ms index build it would sit inside, and the in-memory `OverlayCache` already means a
configuration is applied once per session. On a phone it is a few tens of milliseconds:
less than reading the sources from the cache already costs.

## Method

`scripts/measure-overlay.ts` (`npx tsx scripts/measure-overlay.ts <location> [runs]`):

- Loads `dragonglass-source-5e-all` read-only: `srd` (5,448 elements) and `srd24` (3,362),
  8,810 indexed. The repo still has `source.json`, so the script makes a manifest from it in
  memory, and fills part keys in memory with `fillPartKeys`.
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
| `ContentIndex.build`, no patches | 66.6 ms |
| `ContentIndex.build`, with the 450-op overlay | 83.4 ms |
| `applyPatches` alone, validating patched entities | 11.3 ms |
| `applyPatches` alone, no validation | 8.4 ms |

The overlay adds about 17 ms to a build: the apply, plus validating each touched entity and
its unpatched self (to blame a patch only for errors it introduced). Reading, parsing and
key-filling the two sources is a further ~100 ms, which the overlay doesn't touch.

## Phone-class throttle

Run as:

```sh
systemd-run --user --scope -p CPUQuota=25% -p AllowedCPUs=0 \
  npx tsx scripts/measure-overlay.ts /path/to/dragonglass-source-5e-all 15
```

That pins the process to one core and gives it a quarter of that core's time. Median of 15:

| Step | Time |
| --- | --- |
| `ContentIndex.build`, no patches | 302 ms |
| `ContentIndex.build`, with the 450-op overlay | 404 ms |
| `applyPatches` alone, validating | 87 ms |
| `applyPatches` alone, no validation | 9.4 ms |

Read these with care. A CFS quota isn't a slower CPU: the process runs at full speed for
25 ms of every 100 ms period and then waits, so a step that fits in one slice (the 9 ms
apply without validation) shows no slowdown, and one that just misses (the 11 ms one) pays
a whole 75 ms wait. The builds, which span several periods, show the honest ratio, about
4.5×. A 20% quota gave 415 ms and 604 ms for the two builds.

A better phone estimate scales the desktop figures by that ratio, which is in line with a
mid-range phone's single-thread speed against this desktop: **about 50 ms for the overlay
and 300–400 ms for the whole index build**. The overlay is a small part of an index build
that the plugin already does once per configuration, and the `OverlayCache` keeps it from
being repeated, so a disk cache would save tens of milliseconds at the cost of an
invalidation problem. Not needed.
