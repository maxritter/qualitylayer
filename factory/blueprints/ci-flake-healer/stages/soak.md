# Soak Proof

QualityLayer runs the project's test command five times in a row on the change, then the project checks. One red run of five means the flake is not fixed: read its output and return to the fix.
