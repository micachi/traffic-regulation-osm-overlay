const express = require("express");
const path = require("path");

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = path.resolve(__dirname, "..", "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const DATA_DIR = path.join(ROOT_DIR, "data", "geojson");

const app = express();

app.use("/geojson-data", express.static(DATA_DIR));
app.use(express.static(PUBLIC_DIR));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Viewer listening on http://localhost:${PORT}`);
  console.log(`Serving GeoJSON from: ${DATA_DIR}`);
});
