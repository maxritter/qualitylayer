# Threat matrix

Map each trust boundary the change creates or touches: network input, file paths built from input, shell and SQL calls, tokens and secrets, permissions, CI and agent instructions. For each boundary name the most likely STRIDE threat, rate it, and write the mitigation and the test that proves it. A boundary with no test is not mitigated: say so in the risk.
