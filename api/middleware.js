const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { User } = require('./models');

const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: 'No token provided. Access denied.' });
    }

    jwt.verify(token, process.env.JWT_SECRET || 'secret', async (err, decoded) => {
      if (err) {
        return res.status(403).json({ error: 'Token is invalid or expired.' });
      }

      try {
        let user;
        if (mongoose.connection.readyState === 1) {
          user = await User.findById(decoded.userId);
        } else {
          user = req.app.getMemUser ? req.app.getMemUser(decoded.userId) : null;
        }

        if (!user) {
          return res.status(404).json({ error: 'Associated user account not found.' });
        }
        req.user = user;
        next();
      } catch (dbErr) {
        return res.status(500).json({ error: 'Database error validating token.' });
      }
    });
  } catch (err) {
    console.error('Authentication middleware error:', err);
    return res.status(500).json({ error: 'Internal server error during authentication.' });
  }
};

const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Access denied. Administrator privileges required.' });
  }
  next();
};

module.exports = {
  authenticateToken,
  requireAdmin
};
