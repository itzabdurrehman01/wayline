// app.json holds the settings. This only adds the sub-path used when the web
// version is hosted beside the staff website (WEB_BASE_URL=/app).
module.exports = ({ config }) => ({ ...config, experiments: { ...config.experiments, baseUrl: process.env.WEB_BASE_URL ?? '' } })
