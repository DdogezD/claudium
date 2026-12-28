# Fullscreen performance baseline

Generated section below: `PERF_WRITE_BASELINE=1 bun test tests/terminal/perf.test.ts`
(full run — rewrites only the marker-fenced block). Scenarios run the real CLI
in a PTY (fullscreen alt screen) with a fake streaming API; frame timings come
from `CLAUDE_CODE_FRAME_TIMING_LOG`.

<!-- PERF_BASELINE:BEGIN -->
| scenario | frames | activeFps | fps p50/p95/p99 | frame ms p50/p95/p99/max | renderer p50 | diff p50 | yoga p50 | commit p50 | patches max | RSS start→end (peak) | heap start→end (peak) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| stream | 63 | 26.93 | 38.46/11.9/9.3 | 3.68/7.04/8.76/9.42 | 3.5 | 0.04 | 0.96 | 0 | 1008 | 200.7→314.3 (323.1) MB | 43.8→65.6 (65.6) MB |
| spinner | 39 | 15.61 | 15.38/14.95/13.53 | 0.57/0.82/0.9/0.94 | 0.43 | 0.04 | 0.22 | 0 | 25 | 198.4→200.7 (212.3) MB | 43.7→50.0 (50.0) MB |
| history-resume-500 | 5 | 12.5 | 22.47/5.14/4.71 | 2.39/12.65/14.7/15.21 | 2.33 | 0.06 | 0.3 | 0 | 4544 | 222.6→253.5 (253.5) MB | 38.0→58.8 (58.8) MB |
| history-stream-500 | 61 | 32.59 | 40/19.18/7.47 | 3.2/5.6/5.77/5.79 | 2.93 | 0.04 | 1.23 | 0 | 4844 | 237.0→321.5 (343.0) MB | 58.8→75.3 (75.3) MB |
| history-scroll-500 | 18 | 12.69 | 9.26/8.33/8.33 | 3.09/4.56/4.57/4.57 | 2.52 | 0.27 | 0 | 0 | 5058 | 314.4→312.1 (326.7) MB | 75.3→77.5 (77.5) MB |

## Raw summaries

### stream

```json
{
  "frames": 63,
  "durationMs": 2302,
  "activeFps": 26.93,
  "fpsP50": 38.46,
  "fpsP95": 11.9,
  "fpsP99": 9.3,
  "frameMs": {
    "p50": 3.68,
    "p95": 7.04,
    "p99": 8.76,
    "max": 9.42
  },
  "phases": {
    "renderer": {
      "p50": 3.5,
      "p95": 6.87,
      "p99": 8.61,
      "max": 9.28
    },
    "diff": {
      "p50": 0.04,
      "p95": 0.12,
      "p99": 0.2,
      "max": 0.21
    },
    "optimize": {
      "p50": 0.01,
      "p95": 0.03,
      "p99": 0.03,
      "max": 0.04
    },
    "write": {
      "p50": 0.07,
      "p95": 0.12,
      "p99": 0.2,
      "max": 0.34
    },
    "yoga": {
      "p50": 0.96,
      "p95": 1.86,
      "p99": 2.14,
      "max": 2.2
    },
    "commit": {
      "p50": 0,
      "p95": 0,
      "p99": 0,
      "max": 0
    }
  },
  "patches": {
    "max": 1008,
    "total": 6791
  },
  "rss": {
    "startMb": 200.72,
    "endMb": 314.33,
    "peakMb": 323.07,
    "growthMb": 113.61
  },
  "heap": {
    "startMb": 43.76,
    "endMb": 65.56,
    "peakMb": 65.56
  }
}
```

### spinner

```json
{
  "frames": 39,
  "durationMs": 2435,
  "activeFps": 15.61,
  "fpsP50": 15.38,
  "fpsP95": 14.95,
  "fpsP99": 13.53,
  "frameMs": {
    "p50": 0.57,
    "p95": 0.82,
    "p99": 0.9,
    "max": 0.94
  },
  "phases": {
    "renderer": {
      "p50": 0.43,
      "p95": 0.66,
      "p99": 0.71,
      "max": 0.71
    },
    "diff": {
      "p50": 0.04,
      "p95": 0.07,
      "p99": 0.08,
      "max": 0.08
    },
    "optimize": {
      "p50": 0,
      "p95": 0.01,
      "p99": 0.01,
      "max": 0.01
    },
    "write": {
      "p50": 0.06,
      "p95": 0.1,
      "p99": 0.12,
      "max": 0.13
    },
    "yoga": {
      "p50": 0.22,
      "p95": 0.35,
      "p99": 0.4,
      "max": 0.42
    },
    "commit": {
      "p50": 0,
      "p95": 0,
      "p99": 0,
      "max": 0
    }
  },
  "patches": {
    "max": 25,
    "total": 141
  },
  "rss": {
    "startMb": 198.37,
    "endMb": 200.67,
    "peakMb": 212.3,
    "growthMb": 2.3
  },
  "heap": {
    "startMb": 43.71,
    "endMb": 50,
    "peakMb": 50
  }
}
```

### history-resume-500

```json
{
  "frames": 5,
  "durationMs": 320,
  "activeFps": 12.5,
  "fpsP50": 22.47,
  "fpsP95": 5.14,
  "fpsP99": 4.71,
  "frameMs": {
    "p50": 2.39,
    "p95": 12.65,
    "p99": 14.7,
    "max": 15.21
  },
  "phases": {
    "renderer": {
      "p50": 2.33,
      "p95": 9.49,
      "p99": 10.91,
      "max": 11.27
    },
    "diff": {
      "p50": 0.06,
      "p95": 1.78,
      "p99": 2.13,
      "max": 2.21
    },
    "optimize": {
      "p50": 0,
      "p95": 0.24,
      "p99": 0.29,
      "max": 0.3
    },
    "write": {
      "p50": 0,
      "p95": 0.74,
      "p99": 0.89,
      "max": 0.93
    },
    "yoga": {
      "p50": 0.3,
      "p95": 8.04,
      "p99": 9.16,
      "max": 9.44
    },
    "commit": {
      "p50": 0,
      "p95": 0,
      "p99": 0,
      "max": 0
    }
  },
  "patches": {
    "max": 4544,
    "total": 4544
  },
  "rss": {
    "startMb": 222.61,
    "endMb": 253.53,
    "peakMb": 253.53,
    "growthMb": 30.92
  },
  "heap": {
    "startMb": 37.96,
    "endMb": 58.8,
    "peakMb": 58.8
  }
}
```

### history-stream-500

```json
{
  "frames": 61,
  "durationMs": 1841,
  "activeFps": 32.59,
  "fpsP50": 40,
  "fpsP95": 19.18,
  "fpsP99": 7.47,
  "frameMs": {
    "p50": 3.2,
    "p95": 5.6,
    "p99": 5.77,
    "max": 5.79
  },
  "phases": {
    "renderer": {
      "p50": 2.93,
      "p95": 5.47,
      "p99": 5.67,
      "max": 5.68
    },
    "diff": {
      "p50": 0.04,
      "p95": 0.34,
      "p99": 0.44,
      "max": 0.45
    },
    "optimize": {
      "p50": 0,
      "p95": 0.03,
      "p99": 0.08,
      "max": 0.09
    },
    "write": {
      "p50": 0.06,
      "p95": 0.15,
      "p99": 0.21,
      "max": 0.24
    },
    "yoga": {
      "p50": 1.23,
      "p95": 1.92,
      "p99": 2.28,
      "max": 2.32
    },
    "commit": {
      "p50": 0,
      "p95": 0,
      "p99": 0,
      "max": 0
    }
  },
  "patches": {
    "max": 4844,
    "total": 36334
  },
  "rss": {
    "startMb": 236.98,
    "endMb": 321.5,
    "peakMb": 343,
    "growthMb": 84.52
  },
  "heap": {
    "startMb": 58.8,
    "endMb": 75.27,
    "peakMb": 75.27
  }
}
```

### history-scroll-500

```json
{
  "frames": 18,
  "durationMs": 1340,
  "activeFps": 12.69,
  "fpsP50": 9.26,
  "fpsP95": 8.33,
  "fpsP99": 8.33,
  "frameMs": {
    "p50": 3.09,
    "p95": 4.56,
    "p99": 4.57,
    "max": 4.57
  },
  "phases": {
    "renderer": {
      "p50": 2.52,
      "p95": 3.95,
      "p99": 4.04,
      "max": 4.06
    },
    "diff": {
      "p50": 0.27,
      "p95": 0.44,
      "p99": 0.56,
      "max": 0.59
    },
    "optimize": {
      "p50": 0.03,
      "p95": 0.05,
      "p99": 0.05,
      "max": 0.05
    },
    "write": {
      "p50": 0.09,
      "p95": 0.12,
      "p99": 0.14,
      "max": 0.14
    },
    "yoga": {
      "p50": 0,
      "p95": 0.17,
      "p99": 0.17,
      "max": 0.17
    },
    "commit": {
      "p50": 0,
      "p95": 0,
      "p99": 0,
      "max": 0
    }
  },
  "patches": {
    "max": 5058,
    "total": 60378
  },
  "rss": {
    "startMb": 314.41,
    "endMb": 312.07,
    "peakMb": 326.66,
    "growthMb": -2.34
  },
  "heap": {
    "startMb": 75.27,
    "endMb": 77.47,
    "peakMb": 77.47
  }
}
```

<!-- PERF_BASELINE:END -->

## Optimization results (before → after)

The marker-fenced section above is the pre-optimization baseline (captured
before the fixes below). After fixes: marked `lheading` fast path (avoids
quadratic backtracking during streaming) and horizontal clip fast path in
`Output.get()` — the two changes that affect these scenarios; bounded
`FpsTracker` ring buffer and dead memory-indicator removal are non-perf
hygiene.

| scenario | metric | before | after |
| --- | --- | --- | --- |
| stream | frames / activeFps | 63 / 26.93 | 83 / 36.74 |
| stream | fps p50 / p95 / p99 | 38.46 / 11.9 / 9.3 | 40 / 27.32 / 10.98 |
| stream | frame ms p50 / p95 | 3.68 / 7.04 | 0.77 / 1.18 |
| stream | renderer p50 | 3.5 ms | 0.65 ms |
| spinner | frame ms p50 / p95 | 0.57 / 0.82 | 0.46 / 0.69 |
| history-resume-500 | fps p50 / p95 | 22.47 / 5.14 | 28.17 / 3.8 |
| history-resume-500 | frame ms p50 / p95 | 2.39 / 12.65 | 0.76 / 7.72 |
| history-stream-500 | frame ms p50 / p95 | 3.2 / 5.6 | 0.76 / 1.3 |
| history-stream-500 | fps p95 | 19.18 | 34.84 |
| history-scroll-500 | frame ms p50 / p95 | 3.09 / 4.56 | 1.34 / 1.54 |

Notes:
- `stream` RSS growth (~95-125MB over 2s of streaming) is JSC heap expansion
  (heapUsed grows ~20MB) — after forced GC the live heap is flat across
  turns, so it is not an unbounded leak; the baseline `spinner` scenario shows
  steady-state RSS growth of only ~1-2MB.
- The full message pipeline (`normalizeMessages` + grouping + collapse +
  lookups) measured ~3-5ms per append on an 8000-message history (standalone
  benchmark, not one of the scenarios above); it did not need incremental
  caching at this scale.
