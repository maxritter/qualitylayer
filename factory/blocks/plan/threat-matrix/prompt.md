# Threat matrix

Map each trust boundary the change creates or touches: network endpoints, file paths built from input, shell calls, tokens, permissions, CI and agent instructions. For each boundary name the most likely STRIDE threat, rate it, and write the mitigation and the exact test that proves it. Emit one `ql-data` JSON fence matching `data.schema.json`. A boundary with no test is not mitigated: say so in the risk.
