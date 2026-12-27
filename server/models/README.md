# Bedside risk model

`vitals-model.json.gz` is the gradient-boosted model from [VitalWatch](https://github.com/muhmmadalikhan94/vitalwatch) (MIT, copyright 2026 Muhammad Ali Khan), a joint project with this repository's author. The trained trees were exported from scikit-learn to plain JSON, so the server can use them without Python. `server/test/monitor.test.ts` checks that both give the same answers.

It was trained only on simulated patients. It is not a medical device and must not be used to monitor real people.
