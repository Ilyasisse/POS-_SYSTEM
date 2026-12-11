# Supabase query optimization evidence

Observed on 10 December 2026 for MashAllah_Café. The dashboard and a read-only query of `extensions.pg_stat_statements` both returned **185 slow query patterns**. The dashboard is [Observability → Query Performance](https://supabase.com/dashboard/project/wgqecsoefqeyynbaveum/observability/query-performance).

## How to read the numbers

A pattern qualifies when `total_exec_time + total_plan_time > 1000` milliseconds, across its recorded calls. These are normalized query patterns, not 185 individual slow executions. Calls are all recorded calls for the pattern, not a count of executions above a latency threshold. Statistics are cumulative, with different start dates per entry; the global reset was 9 March 2026. They are not a daily report. Do not reset production statistics to assess this PR.

Production and the inspected main checkout used commit `6d4bcec195c795150f83745002e112d9fa6cdf69`. No hosted mutations, migrations, production release, or cron configuration changes were made.

## Changes and limits

- Admin layout and overview previously repeated four identical count queries in the same render. They now share six nonfinancial totals, cached for 30 seconds after successful completion, with one in-flight refresh per warm process. Authorization still runs for each caller. Expired entries are not served on refresh failures. A cold admin overview uses six catalog counts rather than ten; a warm request uses zero catalog counts. Operational order counts and financial queries remain live. Cold starts and separate server processes have separate caches. This branch is single-cafe; a future cafeteria-aware port must key the cache by the resolved cafeteria.
- Public menu categories no longer probe Products once for existence and again for the included product list. The product query keeps availability filtering; application code removes categories with no eligible products. PAID-only sales ranking, prices and sorting are retained. Older unrestricted bestseller SQL exists in the statistics but is absent from current main.
- Scheduler scans no longer left-join a grouped count of all runs. A schedule-specific count is issued only after a successful serializable claim. Disabled WhatsApp processing skips acquiring/deleting a database lease. Enabled processing retains its existing lease and delivery logic.
- Gateway status requests only the two timestamps instead of the complete record; Prisma additionally selects the primary key internally (three SQL columns instead of six). Authorization, its 150-second online threshold and 30-second client polling stay unchanged. Heartbeat writes were not changed: the historical high-volume row had not received a heartbeat in roughly 42 days at inspection.
- The largest app-owned cumulative entry is the database-side scheduler invocation (about 521 seconds over 15,391 calls). Its Vault/pg_net SQL is excluded by the code-only scope. These application changes cannot eliminate that database-side cost. Supabase authentication, pooler, dashboard, inspection and replication queries are likewise excluded.

## Representative read-only plan inspection

Before implementation, the category existence query used a semi-join and eight Product index probes (20 shared blocks; execution 3.211 ms). Removing that existence predicate yielded a category-only scan (4 shared blocks; execution 2.540 ms), returning eight categories instead of seven before application filtering. These are individual illustrative plans, not a reliable latency benchmark. Both complete query paths still load eligible products, and the new path filters out the extra empty category. Validate behavior and query shape rather than extrapolating a percentage speedup from these samples.

## Complete reviewed inventory

The table contains every qualifying entry from the read-only snapshot, ordered by total server time. SQL text, literals, request data and result rows are deliberately omitted. Query IDs plus roles identify the patterns; total time includes planning, while mean time is execution only. “Admin totals” and “Menu category loading” identify families; filtered listing counts and other callers in those families are not automatically cached or rewritten.

|   # | Query ID             | Role                    |  Calls | Mean execution ms |  Total ms | Family                     | Disposition                                                        |
| --: | -------------------- | ----------------------- | -----: | ----------------: | --------: | -------------------------- | ------------------------------------------------------------------ |
|   1 | 1689837619145390454  | pgbouncer               | 497970 |             1.106 | 550629.08 | Supabase service           | Leave managed SQL unchanged                                        |
|   2 | 8464207319758480751  | postgres                |  15394 |            33.852 | 521125.02 | Scheduler database trigger | Database function excluded; optimize application work only         |
|   3 | 8580411586163530256  | pgbouncer               |   7128 |            69.253 | 493635.28 | Supabase service           | Leave managed SQL unchanged                                        |
|   4 | -9198012870575680881 | postgres                |  10481 |            30.413 | 318761.46 | Inspection or replication  | Outside POS request path                                           |
|   5 | -2647655532108368607 | postgres                |    915 |           235.537 | 215516.77 | Metadata or diagnostics    | Outside POS request path                                           |
|   6 | -2147535516778611401 | postgres                |     97 |          1935.231 | 187717.40 | Metadata or diagnostics    | Outside POS request path                                           |
|   7 | -7726440967385220442 | authenticator           |    569 |           296.283 | 168584.87 | Supabase service           | Leave managed SQL unchanged                                        |
|   8 | -6538014460552146311 | postgres                |  53410 |             2.533 | 135307.21 | Payment gateway            | Historical write; preserve payment behavior                        |
|   9 | 7312119217940233758  | supabase_admin          |  15392 |             6.534 | 100566.46 | Supabase service           | Leave managed SQL unchanged                                        |
|  10 | -3804049487991629177 | postgres                |   5343 |            11.642 |  62205.67 | Metadata or diagnostics    | Outside POS request path                                           |
|  11 | 4868794970434878014  | supabase_admin          |    275 |           222.033 |  61058.96 | Supabase service           | Leave managed SQL unchanged                                        |
|  12 | 4106724622966686066  | postgres                |  10481 |             5.806 |  60851.29 | Metadata or diagnostics    | Outside POS request path                                           |
|  13 | 1400679778476113491  | postgres                |  14628 |             3.027 |  44273.03 | Scheduler lease            | Skip only when disabled; retain enabled-mode locking               |
|  14 | -2285285057608348820 | supabase_admin          |  38343 |             1.052 |  40345.82 | Supabase service           | Leave managed SQL unchanged                                        |
|  15 | -8573569200404487381 | supabase_admin          |  38343 |             1.015 |  38905.66 | Supabase service           | Leave managed SQL unchanged                                        |
|  16 | -1368919766788970690 | authenticator           |    569 |            43.878 |  24966.43 | Supabase service           | Leave managed SQL unchanged                                        |
|  17 | -4864666557527507574 | postgres                |   1010 |            23.354 |  23588.04 | Metadata or diagnostics    | Outside POS request path                                           |
|  18 | 5299301975933694258  | authenticator           |    566 |            37.300 |  21111.64 | Supabase service           | Leave managed SQL unchanged                                        |
|  19 | -2726354561181593712 | postgres                |   5343 |             3.931 |  21004.50 | Inspection or replication  | Outside POS request path                                           |
|  20 | 8250537159495903942  | postgres                |   1567 |            13.389 |  20981.25 | Metadata or diagnostics    | Outside POS request path                                           |
|  21 | -1797792157264076365 | postgres                |   1807 |            10.620 |  19190.02 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  22 | -3076875962393720596 | postgres                |     78 |           236.202 |  18423.73 | Metadata or diagnostics    | Outside POS request path                                           |
|  23 | -2348700912714202802 | postgres                |   5718 |             3.193 |  18260.26 | Sales ranking              | Current PAID-only ranking retained; legacy shapes identified       |
|  24 | -902132887822798486  | supabase_auth_admin     | 143791 |             0.124 |  17827.27 | Supabase service           | Leave managed SQL unchanged                                        |
|  25 | 1528135177584734550  | postgres                |    339 |            50.956 |  17274.21 | Metadata or diagnostics    | Outside POS request path                                           |
|  26 | -6816910527330121292 | postgres                |   5343 |             3.178 |  16978.46 | Metadata or diagnostics    | Outside POS request path                                           |
|  27 | -7636120669495855217 | supabase_admin          |    275 |            57.179 |  15724.31 | Supabase service           | Leave managed SQL unchanged                                        |
|  28 | 5617482401234520595  | supabase_admin          |  15392 |             0.970 |  14932.46 | Supabase service           | Leave managed SQL unchanged                                        |
|  29 | -2008055246659246241 | postgres                |    174 |            78.059 |  13582.19 | Metadata or diagnostics    | Outside POS request path                                           |
|  30 | 6485049018822734576  | postgres                |    186 |            72.818 |  13544.12 | Transactional locking      | Preserve settlement and concurrency behavior                       |
|  31 | -6077230151208608042 | postgres                |  13029 |             1.034 |  13474.81 | Supplier scheduler         | Remove eager whole-table run aggregation                           |
|  32 | 3179975449103467634  | postgres                |  10481 |             1.256 |  13162.68 | Metadata or diagnostics    | Outside POS request path                                           |
|  33 | 6210997391053278587  | supabase_read_only_user |     11 |          1142.081 |  12562.89 | Supabase service           | Leave managed SQL unchanged                                        |
|  34 | -2274209716896360439 | supabase_auth_admin     | 146482 |             0.086 |  12548.68 | Supabase service           | Leave managed SQL unchanged                                        |
|  35 | 3267467293952329692  | postgres                |    776 |            15.837 |  12289.62 | Metadata or diagnostics    | Outside POS request path                                           |
|  36 | -8789528950430113317 | supabase_auth_admin     |   1531 |             7.436 |  11385.14 | Supabase service           | Leave managed SQL unchanged                                        |
|  37 | -1720764314978235132 | postgres                |    155 |            70.265 |  10891.06 | Metadata or diagnostics    | Outside POS request path                                           |
|  38 | 1593374252825139146  | supabase_admin          |  15393 |             0.689 |  10598.31 | Supabase service           | Leave managed SQL unchanged                                        |
|  39 | -3295811500687232870 | postgres                |     33 |           311.053 |  10264.75 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
|  40 | -4947716871114429284 | supabase_admin          |    181 |            54.573 |   9877.74 | Supabase service           | Leave managed SQL unchanged                                        |
|  41 | 7884962389264698955  | postgres                |    589 |            16.317 |   9610.52 | Metadata or diagnostics    | Outside POS request path                                           |
|  42 | -5152120277130403358 | postgres                |     83 |           113.901 |   9453.82 | Metadata or diagnostics    | Outside POS request path                                           |
|  43 | 5061829208393339328  | supabase_auth_admin     | 144375 |             0.065 |   9353.26 | Supabase service           | Leave managed SQL unchanged                                        |
|  44 | -1716421701957738214 | supabase_admin          |    275 |            33.797 |   9294.05 | Supabase service           | Leave managed SQL unchanged                                        |
|  45 | 3417695798892895197  | supabase_auth_admin     |    999 |             9.285 |   9275.80 | Supabase service           | Leave managed SQL unchanged                                        |
|  46 | 4566076159892086781  | postgres                |     88 |           105.001 |   9240.07 | Metadata or diagnostics    | Outside POS request path                                           |
|  47 | 2349365507609711936  | supabase_admin          |    826 |            10.619 |   8771.55 | Supabase service           | Leave managed SQL unchanged                                        |
|  48 | -6389502247841362218 | postgres                |    187 |            46.109 |   8622.43 | Metadata or diagnostics    | Outside POS request path                                           |
|  49 | 1786352337803501260  | postgres                |  41720 |             0.201 |   8373.07 | Admin totals               | Share 30-second cache for nonfinancial totals                      |
|  50 | -5326432005657835993 | postgres                |    541 |            14.368 |   7773.00 | Metadata or diagnostics    | Outside POS request path                                           |
|  51 | -2973513850997433469 | postgres                |     23 |           336.307 |   7735.06 | Metadata or diagnostics    | Outside POS request path                                           |
|  52 | 2130757194393790327  | postgres                |     40 |           191.949 |   7677.98 | Transactional locking      | Preserve settlement and concurrency behavior                       |
|  53 | -5177437022918930568 | supabase_admin          |  18395 |             0.417 |   7666.58 | Supabase service           | Leave managed SQL unchanged                                        |
|  54 | 9217107978124911598  | postgres                |   2270 |             3.342 |   7585.71 | Menu category loading      | Remove redundant existence probe in current public menu loader     |
|  55 | 239315739523985256   | postgres                |  40868 |             0.183 |   7465.09 | Admin totals               | Share 30-second cache for nonfinancial totals                      |
|  56 | 8788645832399003507  | postgres                |    170 |            43.087 |   7324.87 | Metadata or diagnostics    | Outside POS request path                                           |
|  57 | -2253121560837301676 | postgres                |    593 |            11.990 |   7110.19 | Metadata or diagnostics    | Outside POS request path                                           |
|  58 | 3852116270284027781  | postgres                |   2280 |             3.032 |   6911.98 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  59 | 6511314989108726490  | postgres                |  33937 |             0.196 |   6636.45 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  60 | -4350002980815958391 | postgres                |    326 |            19.882 |   6481.42 | Metadata or diagnostics    | Outside POS request path                                           |
|  61 | 3749267876309250131  | supabase_read_only_user |      4 |          1563.776 |   6255.10 | Supabase service           | Leave managed SQL unchanged                                        |
|  62 | 4856178680282397617  | postgres                |    280 |            22.015 |   6164.06 | Metadata or diagnostics    | Outside POS request path                                           |
|  63 | 803276496232842429   | supabase_auth_admin     |   1492 |             3.987 |   5948.45 | Supabase service           | Leave managed SQL unchanged                                        |
|  64 | 9139383688474518245  | supabase_auth_admin     |    532 |            11.176 |   5945.80 | Supabase service           | Leave managed SQL unchanged                                        |
|  65 | 5597544948250423884  | postgres                |   1248 |             4.752 |   5930.65 | Sales ranking              | Current PAID-only ranking retained; legacy shapes identified       |
|  66 | 2212496615061155845  | postgres                |   1184 |             4.840 |   5730.05 | Metadata or diagnostics    | Outside POS request path                                           |
|  67 | -2073166519428774482 | postgres                |  17828 |             0.320 |   5696.10 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  68 | 9107665952436123718  | postgres                |  14602 |             0.367 |   5360.83 | Scheduler lease            | Skip only when disabled; retain enabled-mode locking               |
|  69 | 4428565640175106611  | supabase_auth_admin     | 146415 |             0.036 |   5314.53 | Supabase service           | Leave managed SQL unchanged                                        |
|  70 | 6061308297591791725  | postgres                |    255 |            18.780 |   4788.85 | Inspection or replication  | Outside POS request path                                           |
|  71 | -5181553487019257658 | supabase_auth_admin     |   5721 |             0.784 |   4482.42 | Supabase service           | Leave managed SQL unchanged                                        |
|  72 | 1405419859737637194  | postgres                |  26848 |             0.165 |   4423.65 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  73 | 7164003139456648833  | supabase_admin          |  15392 |             0.277 |   4268.22 | Supabase service           | Leave managed SQL unchanged                                        |
|  74 | -6184308360563333927 | supabase_auth_admin     |   3169 |             1.318 |   4176.79 | Supabase service           | Leave managed SQL unchanged                                        |
|  75 | -6680592359692541813 | postgres                |   1249 |             3.264 |   4076.45 | Menu category loading      | Remove redundant existence probe in current public menu loader     |
|  76 | 2297476972185088272  | postgres                |    128 |            31.688 |   4056.11 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
|  77 | 7052111947629125856  | postgres                |    169 |            23.712 |   4007.26 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
|  78 | -7079502008896110136 | postgres                |  13029 |             0.301 |   3926.56 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  79 | 3077665378059870916  | postgres                |     65 |            58.435 |   3798.26 | Metadata or diagnostics    | Outside POS request path                                           |
|  80 | 7993459592542200610  | postgres                |  25949 |             0.137 |   3564.17 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  81 | 8598035782120552288  | postgres                |   1976 |             1.803 |   3562.38 | Menu category loading      | Remove redundant existence probe in current public menu loader     |
|  82 | -4835078268945562025 | supabase_admin          |  15392 |             0.226 |   3474.12 | Supabase service           | Leave managed SQL unchanged                                        |
|  83 | -5257179667699399331 | postgres                |    822 |             4.167 |   3425.04 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  84 | -1632729103947873238 | supabase_auth_admin     | 144372 |             0.024 |   3400.94 | Supabase service           | Leave managed SQL unchanged                                        |
|  85 | -5450541783198011430 | service_role            |   6455 |             0.508 |   3276.03 | Supabase service           | Leave managed SQL unchanged                                        |
|  86 | 1322086637474572806  | supabase_auth_admin     |   1531 |             2.108 |   3226.98 | Supabase service           | Leave managed SQL unchanged                                        |
|  87 | 5120568783479274027  | supabase_admin          |  15392 |             0.209 |   3222.75 | Supabase service           | Leave managed SQL unchanged                                        |
|  88 | 4889338074402840420  | postgres                |   5343 |             0.598 |   3193.44 | Metadata or diagnostics    | Outside POS request path                                           |
|  89 | 3168749250602942448  | postgres                |    389 |             8.158 |   3173.42 | Metadata or diagnostics    | Outside POS request path                                           |
|  90 | 5474496179397009525  | postgres                |    128 |            24.656 |   3155.99 | Inspection or replication  | Outside POS request path                                           |
|  91 | -4616832715428493229 | postgres                |  41163 |             0.077 |   3152.81 | Admin totals               | Share 30-second cache for nonfinancial totals                      |
|  92 | -7941746945428736539 | postgres                |  10481 |             0.301 |   3150.90 | Metadata or diagnostics    | Outside POS request path                                           |
|  93 | -343865151169727808  | postgres                |    297 |            10.476 |   3111.32 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
|  94 | 8580411586163530256  | supabase_admin          |     55 |            54.112 |   2976.18 | Supabase service           | Leave managed SQL unchanged                                        |
|  95 | 930412354187264422   | postgres                |   1252 |             2.373 |   2971.58 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  96 | -7508177729107173035 | postgres                |  35172 |             0.084 |   2963.52 | Other application read     | Reviewed; outside focused repeated-work changes                    |
|  97 | -8031926191321669092 | postgres                |     85 |            34.690 |   2948.68 | Metadata or diagnostics    | Outside POS request path                                           |
|  98 | 3396884957797646053  | supabase_admin          |  87992 |             0.033 |   2889.67 | Supabase service           | Leave managed SQL unchanged                                        |
|  99 | 5885220252769655568  | postgres                |   3104 |             0.916 |   2842.10 | Metadata or diagnostics    | Outside POS request path                                           |
| 100 | 3912751625198982508  | supabase_admin          |     97 |            29.289 |   2840.99 | Supabase service           | Leave managed SQL unchanged                                        |
| 101 | -2983287083491762913 | postgres                |      2 |          1413.642 |   2827.28 | Metadata or diagnostics    | Outside POS request path                                           |
| 102 | 4019984740110201165  | postgres                |    284 |             9.936 |   2821.72 | Inspection or replication  | Outside POS request path                                           |
| 103 | -3539484496028457064 | postgres                |    198 |            13.874 |   2747.01 | Metadata or diagnostics    | Outside POS request path                                           |
| 104 | -4870852568264110144 | postgres                |    306 |             8.935 |   2734.15 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 105 | -5037178648117258678 | postgres                |      2 |          1340.787 |   2681.57 | Metadata or diagnostics    | Outside POS request path                                           |
| 106 | -6019717523838313193 | authenticator           |    569 |             4.654 |   2648.25 | Supabase service           | Leave managed SQL unchanged                                        |
| 107 | -34853401187108768   | postgres                |  36766 |             0.070 |   2586.34 | Admin totals               | Share 30-second cache for nonfinancial totals                      |
| 108 | 960217347109209589   | postgres                |    252 |            10.211 |   2573.23 | Inspection or replication  | Outside POS request path                                           |
| 109 | -6056138027579938367 | postgres                |    125 |            20.367 |   2545.84 | Inspection or replication  | Outside POS request path                                           |
| 110 | -4085597251499286852 | postgres                |   1980 |             1.273 |   2519.79 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 111 | 9133328083855935004  | postgres                |    282 |             8.887 |   2506.13 | Metadata or diagnostics    | Outside POS request path                                           |
| 112 | 155063394615594263   | postgres                |    118 |            21.225 |   2504.50 | Inspection or replication  | Outside POS request path                                           |
| 113 | -2408875213019128634 | postgres                |  35260 |             0.071 |   2499.75 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 114 | 4722613050906439992  | service_role            |    169 |            14.759 |   2494.31 | Supabase service           | Leave managed SQL unchanged                                        |
| 115 | 9221676698627494215  | postgres                |    473 |             5.098 |   2411.31 | Inspection or replication  | Outside POS request path                                           |
| 116 | 1603076838101983475  | postgres                |  36093 |             0.065 |   2362.63 | Admin totals               | Share 30-second cache for nonfinancial totals                      |
| 117 | -974820132532105562  | postgres                |   1578 |             1.430 |   2256.87 | Menu category loading      | Remove redundant existence probe in current public menu loader     |
| 118 | 401992939289010734   | postgres                |      8 |           275.480 |   2203.84 | Metadata or diagnostics    | Outside POS request path                                           |
| 119 | 7602062597800665993  | postgres                |   3175 |             0.683 |   2169.53 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 120 | -9214528214667797741 | postgres                |    283 |             7.572 |   2142.98 | Inspection or replication  | Outside POS request path                                           |
| 121 | -4468214199999594974 | service_role            |   1555 |             1.342 |   2086.13 | Supabase service           | Leave managed SQL unchanged                                        |
| 122 | 3389404502737619223  | postgres                |     85 |            24.294 |   2065.01 | Inspection or replication  | Outside POS request path                                           |
| 123 | 4272184973515172242  | authenticator           |    569 |             3.617 |   2057.88 | Supabase service           | Leave managed SQL unchanged                                        |
| 124 | -6607799776812856231 | postgres                |      2 |          1026.885 |   2053.77 | Metadata or diagnostics    | Outside POS request path                                           |
| 125 | -8834118170069825459 | supabase_admin          |    204 |            10.042 |   2048.63 | Supabase service           | Leave managed SQL unchanged                                        |
| 126 | -8519950842017671353 | postgres                |    296 |             6.883 |   2037.51 | Inspection or replication  | Outside POS request path                                           |
| 127 | 2257680276861578258  | supabase_auth_admin     |   2358 |             0.864 |   2036.62 | Supabase service           | Leave managed SQL unchanged                                        |
| 128 | 1105106260940395577  | postgres                |    118 |            16.958 |   2001.07 | Inspection or replication  | Outside POS request path                                           |
| 129 | 5346047804145241803  | postgres                |    234 |             8.500 |   1989.02 | Inspection or replication  | Outside POS request path                                           |
| 130 | -3545940895850851735 | service_role            |    408 |             4.812 |   1963.40 | Supabase service           | Leave managed SQL unchanged                                        |
| 131 | -1165493611222688753 | postgres                |    166 |            11.759 |   1951.97 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 132 | 8426454832947191955  | postgres                |     48 |            39.846 |   1912.59 | Metadata or diagnostics    | Outside POS request path                                           |
| 133 | -2736144584718551964 | postgres                |    255 |             7.433 |   1895.34 | Inspection or replication  | Outside POS request path                                           |
| 134 | -8901367469777831372 | postgres                |    484 |             3.777 |   1828.19 | Metadata or diagnostics    | Outside POS request path                                           |
| 135 | 48790876421065918    | postgres                |  26850 |             0.068 |   1821.45 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 136 | 5633340995577949993  | postgres                |     29 |            62.463 |   1811.44 | Transactional locking      | Preserve settlement and concurrency behavior                       |
| 137 | 6518635819334345904  | postgres                |    284 |             6.278 |   1782.86 | Inspection or replication  | Outside POS request path                                           |
| 138 | 3341600687092967118  | supabase_auth_admin     |    532 |             3.299 |   1755.02 | Supabase service           | Leave managed SQL unchanged                                        |
| 139 | 2819540232636588955  | postgres                |    148 |            11.856 |   1754.68 | Inspection or replication  | Outside POS request path                                           |
| 140 | -2019807399791431070 | postgres                |  22591 |             0.077 |   1746.03 | Payment gateway            | Narrow status read to timestamps                                   |
| 141 | 8445658452932199974  | postgres                |   8186 |             0.208 |   1704.64 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 142 | 199267802082241877   | supabase_read_only_user |      1 |          1673.536 |   1673.54 | Supabase service           | Leave managed SQL unchanged                                        |
| 143 | -6526519401774896737 | service_role            |   1136 |             1.460 |   1658.22 | Supabase service           | Leave managed SQL unchanged                                        |
| 144 | 8664647893284828639  | supabase_auth_admin     |    186 |             8.560 |   1592.16 | Supabase service           | Leave managed SQL unchanged                                        |
| 145 | 1192461254150184181  | service_role            |   1972 |             0.795 |   1568.09 | Supabase service           | Leave managed SQL unchanged                                        |
| 146 | -9146010291646238127 | postgres                |    141 |            10.797 |   1522.37 | Inspection or replication  | Outside POS request path                                           |
| 147 | 4193187346287641297  | postgres                |    282 |             5.381 |   1517.47 | Inspection or replication  | Outside POS request path                                           |
| 148 | -6516814074210651709 | postgres                |   2632 |             0.558 |   1468.81 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 149 | 8959731053716180310  | postgres                |     17 |            85.123 |   1447.09 | Transactional locking      | Preserve settlement and concurrency behavior                       |
| 150 | 7899190504599315261  | authenticator           |    571 |             2.502 |   1428.48 | Supabase service           | Leave managed SQL unchanged                                        |
| 151 | 4276702249441981197  | service_role            |   2175 |             0.657 |   1428.08 | Supabase service           | Leave managed SQL unchanged                                        |
| 152 | 7849435065215188329  | postgres                |   4716 |             0.302 |   1424.74 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 153 | 9154690654532462326  | postgres                |   1578 |             0.889 |   1403.08 | Supplier scheduler         | Remove eager whole-table run aggregation                           |
| 154 | -1882085492322994930 | supabase_admin          |    275 |             5.086 |   1398.63 | Supabase service           | Leave managed SQL unchanged                                        |
| 155 | -2459491119076784704 | postgres                |      1 |          1362.496 |   1362.50 | Metadata or diagnostics    | Outside POS request path                                           |
| 156 | -2307893693551641527 | postgres                |    853 |             1.591 |   1357.14 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 157 | 6294902898075702319  | supabase_admin          |    826 |             1.587 |   1311.23 | Supabase service           | Leave managed SQL unchanged                                        |
| 158 | 5427017289433017503  | postgres                |    126 |            10.371 |   1306.72 | Inspection or replication  | Outside POS request path                                           |
| 159 | -4699137610195767146 | supabase_read_only_user |     12 |           108.880 |   1306.56 | Supabase service           | Leave managed SQL unchanged                                        |
| 160 | -3238077855113333641 | postgres                |   1458 |             0.884 |   1288.47 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 161 | 635000543854517312   | postgres                |   4717 |             0.272 |   1281.13 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 162 | -5945916706620701072 | authenticator           |    569 |             2.246 |   1277.97 | Supabase service           | Leave managed SQL unchanged                                        |
| 163 | 961466250274395548   | postgres                |      2 |           638.696 |   1277.39 | Metadata or diagnostics    | Outside POS request path                                           |
| 164 | -668681496484600865  | postgres                |     25 |            50.849 |   1271.22 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 165 | 5790289249716687469  | postgres                |    147 |             8.638 |   1269.71 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 166 | -5349426600693916300 | postgres                |    279 |             4.550 |   1269.36 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 167 | 738958194980461987   | postgres                |    776 |             1.615 |   1253.10 | Metadata or diagnostics    | Outside POS request path                                           |
| 168 | 299627199756641608   | postgres                |     17 |            72.551 |   1233.37 | Metadata or diagnostics    | Outside POS request path                                           |
| 169 | -1729540234444739332 | postgres                |    103 |            11.807 |   1216.12 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 170 | -6557786210524454700 | postgres                |    128 |             9.499 |   1215.93 | Inspection or replication  | Outside POS request path                                           |
| 171 | 5309083013270110960  | postgres                |   4721 |             0.255 |   1202.18 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 172 | 2344350653083139765  | postgres                |     33 |            35.909 |   1185.01 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 173 | -5651970732931320483 | postgres                |      1 |          1171.129 |   1171.13 | Metadata or diagnostics    | Outside POS request path                                           |
| 174 | -733869263948011471  | postgres                |    174 |             6.650 |   1157.02 | Metadata or diagnostics    | Outside POS request path                                           |
| 175 | 7695994962541538817  | postgres                |   2355 |             0.490 |   1153.57 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 176 | 5726777630421930987  | postgres                |  22043 |             0.052 |   1140.24 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 177 | -8159790340233124542 | postgres                |    239 |             4.716 |   1127.23 | Inspection or replication  | Outside POS request path                                           |
| 178 | 3096964839508472220  | postgres                |     54 |            20.862 |   1126.54 | Application writes         | Preserve transactional behavior; no demonstrated read optimization |
| 179 | -7107896990436485060 | service_role            |   1229 |             0.898 |   1103.36 | Supabase service           | Leave managed SQL unchanged                                        |
| 180 | 7358252579306182423  | postgres                |   1566 |             0.702 |   1099.17 | Other application read     | Reviewed; outside focused repeated-work changes                    |
| 181 | -8991374417359220183 | supabase_auth_admin     |    203 |             5.401 |   1096.34 | Supabase service           | Leave managed SQL unchanged                                        |
| 182 | 7542934341645287732  | supabase_admin          |    204 |             5.346 |   1090.64 | Supabase service           | Leave managed SQL unchanged                                        |
| 183 | 2595044297257501551  | postgres                |    142 |             7.158 |   1016.39 | Inspection or replication  | Outside POS request path                                           |
| 184 | -2139941975086037806 | postgres                |    147 |             6.890 |   1012.82 | Inspection or replication  | Outside POS request path                                           |
| 185 | 112865787942588064   | service_role            |   4937 |             0.203 |   1004.45 | Supabase service           | Leave managed SQL unchanged                                        |

## Validation

- `npm run prisma:generate` and `npx tsc --noEmit`: passed using the unchanged schema.
- `npm run build -- --webpack`: passed with an ignored `.env` containing deliberately unusable loopback database/auth endpoints. No hosted credentials were used for builds or tests.
- `npm test` with `TZ=Africa/Nairobi`: 394 passed, one failed. The failure is `restock and metadata edits inherit cafeteria; a stock correction stays current` at `tests/integration/inventory-movement-dates.test.mjs:300`. The same test failed at the same assertion on unchanged main. All ten new regression cases passed.
- Changed-file ESLint with `--max-warnings 0`: passed. Repository-wide ESLint reports six errors and 55 warnings; the six errors in unchanged `scripts/performance/menu-lcp.cjs` were reproduced on main. This PR does not satisfy the proposed repository-wide zero-warning merge gate.
- React Doctor 0.9.23 full source scan: 53/100, 69 findings, identical to unchanged main, with zero new diagnostic fingerprints. Supply-chain scanning was disabled. This PR does not achieve the proposed 100/100 merge gate.
- `git diff --check`: passed.

Prisma 7.10.1 SQL generation was also exercised through a read-only recording adapter with fixture rows. The before/after menu loaders both emitted a category query and a product query; the product SQL was byte-identical for the fixture category, while only the original category query contained `EXISTS`. The original scheduler query contained the grouped run-count left join; the updated query did not. The status SQL selected the primary key plus the two required timestamps, omitting sender and creation/update metadata. This checks SQL generation, not database execution speed.

The cache regression replays 20 simultaneous authenticated callers: one six-query count batch, no additional count queries at 29,999 milliseconds, and one fresh batch at expiry. Separate tests cover denied access on cold and warm caches, failed refresh recovery, completion-based expiry, menu categories without eligible products, scheduler claims and sequence numbers, enabled-mode leases, disabled-mode skips, and gateway authorization/freshness.

Regression tests execute production modules with controlled database/provider dependencies; they do not send messages or mutate hosted data. Authenticated browser workflows and post-deployment performance were not tested. Production improvement requires a reviewed deployment and before/after deltas, since cumulative historical entries do not disappear after a code change.
