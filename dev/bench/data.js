window.BENCHMARK_DATA = {
  "lastUpdate": 1797767803570,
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
      }
    ]
  }
}