require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const path = require('path');
const connectDB = require('./config/database');
const articleRoutes = require('./routes/articles');
const authRoutes = require('./routes/auth');
const uploadRoutes = require('./routes/upload');
const profileRoutes = require('./routes/profile');
const galleryRoutes = require('./routes/gallery');
const contactRoutes = require('./routes/contact');
const webhookRoutes = require('./routes/webhook');
const feed = require('./routes/feed');
const sitemap = require('./routes/sitemap');
const statsRoutes = require('./routes/stats');
const pageRoutes = require('./routes/pages');
const errorHandler = require('./middleware/errorHandler');

const app = express();

// 部署在 Nginx 反向代理之后，信任一层代理才能拿到真实访客 IP
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

const DEFAULT_CORS_ORIGINS = ['https://mar14z.xyz', 'http://mar14z.xyz'];
const envCorsOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
const allowedOrigins = new Set([...DEFAULT_CORS_ORIGINS, ...envCorsOrigins]);
const isLocalOrigin = (origin) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);

app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.has(origin) || (process.env.NODE_ENV !== 'production' && isLocalOrigin(origin))) {
      return callback(null, true);
    }
    return callback(null, false);
  }
}));
app.use(compression());
// 给 webhook 用的原始字节，用于 HMAC 校验
const captureRawBody = (req, res, buf) => { req.rawBody = buf; };

// webhook 需保留原始 body 做签名校验，且 GitHub push 的 payload 可能远超 10kb
app.use('/api/webhook', express.json({ limit: '2mb', verify: captureRawBody }));

// 文章正文较长，单独放宽
app.use('/api/articles', express.json({ limit: '1mb' }));

app.use(express.json({ limit: '50kb', verify: captureRawBody }));
app.use(express.urlencoded({ extended: true, limit: '50kb' }));

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

app.use('/public', express.static(path.join(__dirname, '..', 'public'), {
    maxAge: process.env.NODE_ENV === 'production' ? '5m' : 0,
    etag: true
}));
app.use(express.static(path.join(__dirname, '..', 'public'), {
    maxAge: process.env.NODE_ENV === 'production' ? '5m' : 0,
    etag: true
}));
app.use('/admin', (req, res, next) => {
  // 后台不参与搜索收录
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});
app.use('/admin', express.static(path.join(__dirname, '..', 'admin'), {
    maxAge: process.env.NODE_ENV === 'production' ? '5m' : 0,
    etag: true
}));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads'), {
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
    etag: true
}));

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'admin', 'index.html'));
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'views', 'index.html'));
});

// 文章页和列表页需要服务端输出正文与内链，交给 pages 路由渲染
app.use(pageRoutes);

app.get('/about', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'views', 'about.html'));
});

app.get('/gallery', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'views', 'gallery.html'));
});

app.get('/portfolio', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'views', 'portfolio.html'));
});

app.get('/links', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'views', 'links.html'));
});

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  // webhook 已有独立 HMAC 签名校验，不计入通用 API 限流
  skip: (req) => req.path.startsWith('/webhook'),
  message: { code: 429, message: '请求过于频繁，请稍后再试' }
});
app.use('/api/', limiter);

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { code: 429, message: '登录尝试过多，请稍后再试' }
});

app.use('/api/auth/login', authLimiter);

connectDB();

app.use('/api/articles', articleRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/gallery', galleryRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/webhook', webhookRoutes);
app.use(feed);
app.use(sitemap);
app.use('/api/stats', statsRoutes);

app.get('/api/health', (req, res) => {
  res.json({ code: 200, message: '服务运行正常', timestamp: Date.now() });
});

app.use(errorHandler);

app.use((req, res) => {
  // 接口仍然返回 JSON；页面地址手滑时给一个正常的 HTML 404
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ code: 404, message: '接口不存在' });
  }
  res.status(404).sendFile(path.join(__dirname, '..', 'views', '404.html'));
});

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const server = app.listen(PORT, HOST, () => {
  console.log(`🚀 服务器运行在 http://localhost:${PORT}`);
  console.log(`📱 手机预览: http://${getLocalIP()}:${PORT}`);
  console.log(`📚 API文档: http://localhost:${PORT}/api/health`);
  console.log(`🔐 管理后台: http://localhost:${PORT}/admin`);
  console.log(`📷 图片上传: POST http://localhost:${PORT}/api/upload/image`);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  server.close(() => {
    mongoose.connection.close(false).then(() => {
      console.log('服务器已关闭');
      process.exit(0);
    });
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully...');
  server.close(() => {
    mongoose.connection.close(false).then(() => {
      console.log('服务器已关闭');
      process.exit(0);
    });
  });
});

function getLocalIP() {
  const nets = require('os').networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'YOUR_IP';
}
