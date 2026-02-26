require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const spotifyRoutes = require('./routes/spotify');
const djRoutes = require('./routes/dj');

const app = express();
const PORT = process.env.PORT || 3333;

app.use(cors());
app.use(express.json());

// Request logging
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    console.log(`${req.method} ${req.path}`, req.method === 'POST' ? JSON.stringify(req.body).slice(0, 200) : '');
  }
  next();
});

// API routes
app.use('/api/spotify', spotifyRoutes);
app.use('/api/dj', djRoutes);

// Serve index.html with client ID injected (at root and /callback)
function serveIndex(req, res) {
  const htmlPath = path.join(__dirname, 'public', 'index.html');
  let html = fs.readFileSync(htmlPath, 'utf8');
  html = html.replace(/\{\{SPOTIFY_CLIENT_ID\}\}/g, process.env.SPOTIFY_CLIENT_ID || '');
  res.type('html').send(html);
}

app.get('/', serveIndex);
app.get('/callback', serveIndex);

// Static files (after specific routes so index.html injection works)
app.use(express.static(path.join(__dirname, 'public')));

const HOST = process.env.HOST || '127.0.0.1';
app.listen(PORT, HOST, () => {
  console.log(`MusicBox running at http://${HOST}:${PORT}`);
});
