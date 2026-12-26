# Old Against New

QualityLayer runs the old and the new code on the same input and compares them row by row, then runs the project checks. A value that moved without a reason, or one that should have moved and did not, goes back to Build.

Trace one of those rows back to the input. If the code is wrong, fix the code. If the rule reaches rows nobody has agreed on, or an old error is now corrected, ask the person with that row and both values. It gets its reason in `compare.json` once they agree.
