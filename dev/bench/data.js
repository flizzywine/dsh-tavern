window.BENCHMARK_DATA = {
  "lastUpdate": 1797768065697,
  "repoUrl": "https://github.com/flizzywine/dsh-tavern",
  "entries": {
    "Mobile Web Benchmark (4x CPU)": [
      {
        "commit": {
          "author": {
            "email": "1041958497@qq.com",
            "name": "flizzywine",
            "username": "flizzywine"
          },
          "committer": {
            "email": "1041958497@qq.com",
            "name": "flizzywine",
            "username": "flizzywine"
          },
          "distinct": true,
          "id": "232ffa243f34dbbb20a306d8bab44297b9ffc605",
          "message": "fix(ci): 修复移动端 Web 基准的隔离配置和开局入口",
          "timestamp": "2026-12-20T19:48:34+08:00",
          "tree_id": "b675c18fce70194044cf2dc876ef595e5637bf96",
          "url": "https://github.com/flizzywine/dsh-tavern/commit/232ffa243f34dbbb20a306d8bab44297b9ffc605"
        },
        "date": 1797767802881,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "Mobile Web FCP (4x CPU)",
            "value": 336,
            "unit": "ms",
            "extra": "min=324, max=384, runs=3"
          },
          {
            "name": "Streaming Total Blocking Time (TBT)",
            "value": 2171,
            "unit": "ms",
            "extra": "min=2152, max=2402, runs=3"
          },
          {
            "name": "Streaming Max Long Task",
            "value": 367,
            "unit": "ms",
            "extra": "min=352, max=383, runs=3"
          },
          {
            "name": "Mobile Scroll Frame Time P95",
            "value": 16.8,
            "unit": "ms",
            "extra": "min=16.7, max=16.8, runs=3"
          },
          {
            "name": "JS Heap Used Peak",
            "value": 68.71,
            "unit": "MB",
            "extra": "min=64.85, max=73.91, runs=3"
          }
        ]
      },
      {
        "commit": {
          "author": {
            "email": "1041958497@qq.com",
            "name": "flizzywine",
            "username": "flizzywine"
          },
          "committer": {
            "email": "1041958497@qq.com",
            "name": "flizzywine",
            "username": "flizzywine"
          },
          "distinct": true,
          "id": "fdbaa983b339f9df1ee59f2704b90f7ef39bc0c8",
          "message": "fix(ci): initialize mobile web benchmark history",
          "timestamp": "2026-12-20T19:56:55+08:00",
          "tree_id": "9f50fa302ad513e9437648b5da7f090b703afd6a",
          "url": "https://github.com/flizzywine/dsh-tavern/commit/fdbaa983b339f9df1ee59f2704b90f7ef39bc0c8"
        },
        "date": 1797768064280,
        "tool": "customSmallerIsBetter",
        "benches": [
          {
            "name": "Mobile Web FCP (4x CPU)",
            "value": 544,
            "unit": "ms",
            "extra": "min=516, max=592, runs=3"
          },
          {
            "name": "Streaming Total Blocking Time (TBT)",
            "value": 6901,
            "unit": "ms",
            "extra": "min=4934, max=6949, runs=3"
          },
          {
            "name": "Streaming Max Long Task",
            "value": 1342,
            "unit": "ms",
            "extra": "min=709, max=1388, runs=3"
          },
          {
            "name": "Mobile Scroll Frame Time P95",
            "value": 16.8,
            "unit": "ms",
            "extra": "min=16.8, max=16.8, runs=3"
          },
          {
            "name": "JS Heap Used Peak",
            "value": 60.59,
            "unit": "MB",
            "extra": "min=57.04, max=71.98, runs=3"
          }
        ]
      }
    ]
  }
}