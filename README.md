# Tempo setup runs

I emailed Tempo on December 22 with a link to an earlier project at this address. Part of it was wrong, so I took it down and I am replacing it with real runs of Tempo's documented setup prompt.

What was wrong: I called it a bug that `tempo canvas validate` returns `valid: true` while a canvas has type errors. Tempo documents that behaviour. Type errors are counted in `canvas_type_errors`, and the command still exits 1.
