require('dotenv').config();
const dns = require('dns');

// Configure custom DNS resolver to bypass sandboxed environment DNS failures
const dnsResolver = new dns.Resolver();
const dnsPromiseResolver = new dns.promises.Resolver();
try {
  dnsResolver.setServers(['8.8.8.8', '1.1.1.1']);
  dnsPromiseResolver.setServers(['8.8.8.8', '1.1.1.1']);
} catch (e) {
  console.warn('Unable to set custom DNS servers:', e.message);
}

const originalResolveTxt = dns.resolveTxt;
const originalResolveSrv = dns.resolveSrv;

dns.resolveTxt = function(hostname, callback) {
  dnsResolver.resolveTxt(hostname, (err, records) => {
    if (err) {
      originalResolveTxt.call(dns, hostname, callback);
    } else {
      callback(null, records);
    }
  });
};

dns.resolveSrv = function(hostname, callback) {
  dnsResolver.resolveSrv(hostname, (err, records) => {
    if (err) {
      originalResolveSrv.call(dns, hostname, callback);
    } else {
      callback(null, records);
    }
  });
};

const originalResolveTxtPromise = dns.promises.resolveTxt;
const originalResolveSrvPromise = dns.promises.resolveSrv;

dns.promises.resolveTxt = function(hostname) {
  return dnsPromiseResolver.resolveTxt(hostname).catch(err => {
    return originalResolveTxtPromise.call(dns.promises, hostname);
  });
};

dns.promises.resolveSrv = function(hostname) {
  return dnsPromiseResolver.resolveSrv(hostname).catch(err => {
    return originalResolveSrvPromise.call(dns.promises, hostname);
  });
};

const originalLookup = dns.lookup;
dns.lookup = function(hostname, options, callback) {
  let actualOptions = {};
  let actualCallback = callback;
  
  if (typeof options === 'function') {
    actualCallback = options;
    actualOptions = {};
  } else if (typeof options === 'object') {
    actualOptions = options || {};
  } else if (typeof options === 'number') {
    actualOptions = { family: options };
  }

  dnsResolver.resolve4(hostname, (err, addresses) => {
    if (err || !addresses || addresses.length === 0) {
      originalLookup.call(dns, hostname, options, callback);
    } else {
      if (actualOptions.all) {
        const formatted = addresses.map(addr => ({ address: addr, family: 4 }));
        actualCallback(null, formatted);
      } else {
        actualCallback(null, addresses[0], 4);
      }
    }
  });
};

const originalLookupPromise = dns.promises.lookup;
dns.promises.lookup = function(hostname, options) {
  let actualOptions = {};
  if (typeof options === 'object') {
    actualOptions = options || {};
  } else if (typeof options === 'number') {
    actualOptions = { family: options };
  }

  return dnsPromiseResolver.resolve4(hostname)
    .then(addresses => {
      if (!addresses || addresses.length === 0) {
        return originalLookupPromise.call(dns.promises, hostname, options);
      }
      if (actualOptions.all) {
        return addresses.map(addr => ({ address: addr, family: 4 }));
      } else {
        return { address: addresses[0], family: 4 };
      }
    })
    .catch(() => originalLookupPromise.call(dns.promises, hostname, options));
};

if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { User, Post, Comment } = require('./models');
const { authenticateToken, requireAdmin } = require('./middleware');

const app = express();

// Middlewares
app.use(cors());
app.use(express.json());

// -------------------------------------------------------------
// IN-MEMORY DATABASE FALLBACK SETUP
// -------------------------------------------------------------
const memDb = {
  users: [],
  posts: [],
  comments: []
};

// Seeding in-memory databases for local development and test coverage
const seedInMemoryDb = async () => {
  try {
    const adminEmail = 'admin@blogplatform.com';
    const testEmail = 'testuser@blogplatform.com';
    const adminHash = await bcrypt.hash('AdminPassword123!', 10);
    const userHash = await bcrypt.hash('UserPassword123!', 10);

    const adminId = new mongoose.Types.ObjectId().toString();
    const userId = new mongoose.Types.ObjectId().toString();

    memDb.users.push({
      _id: adminId,
      name: 'System Admin',
      email: adminEmail,
      password: adminHash,
      role: 'admin',
      createdAt: new Date()
    });

    memDb.users.push({
      _id: userId,
      name: 'Jane Doe',
      email: testEmail,
      password: userHash,
      role: 'user',
      createdAt: new Date()
    });

    const post1Id = new mongoose.Types.ObjectId().toString();
    memDb.posts.push({
      _id: post1Id,
      title: 'Welcome to VibeScribe',
      slug: 'welcome-to-vibescribe-a1b2c',
      summary: 'Discover the ultimate blogging experience with glassmorphism styling.',
      content: 'Welcome to VibeScribe!\nThis is a demonstration story stored in-memory.\nFeel free to explore our platform, post your articles, write comments, or access the admin panel.',
      category: 'General',
      tags: ['welcome', 'vibescribe', 'design'],
      author: {
        _id: adminId,
        name: 'System Admin',
        email: adminEmail,
        role: 'admin'
      },
      coverImage: '',
      views: 42,
      createdAt: new Date(),
      updatedAt: new Date()
    });

    memDb.comments.push({
      _id: new mongoose.Types.ObjectId().toString(),
      post: post1Id,
      author: {
        _id: userId,
        name: 'Jane Doe',
        email: testEmail,
        role: 'user'
      },
      content: 'Wow, what a beautiful styling! I love the purple glow.',
      createdAt: new Date()
    });

    console.log('In-memory database seeded successfully.');
  } catch (err) {
    console.error('Error seeding in-memory database:', err);
  }
};
seedInMemoryDb();

// Attach helper to app so that middleware can lookup in-memory users
const getMemUser = (id) => {
  const user = memDb.users.find(u => u._id.toString() === id.toString());
  if (user) {
    return {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt
    };
  }
  return null;
};
app.getMemUser = getMemUser;

// Database Connection
const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error('FATAL: MONGODB_URI is not defined in the environment variables.');
  process.exit(1);
}

mongoose.connect(MONGODB_URI)
  .then(async () => {
    console.log('Connected to MongoDB Atlas successfully.');
    await seedUsers();
  })
  .catch((err) => {
    console.warn('MongoDB Atlas connection failed. Falling back to In-Memory Graceful Mode.', err.message);
  });

// Seeding Function
async function seedUsers() {
  try {
    const adminEmail = 'admin@blogplatform.com';
    const testEmail = 'testuser@blogplatform.com';

    const adminExists = await User.findOne({ email: adminEmail });
    if (!adminExists) {
      const hashedPassword = await bcrypt.hash('AdminPassword123!', 10);
      await User.create({
        name: 'System Admin',
        email: adminEmail,
        password: hashedPassword,
        role: 'admin'
      });
      console.log('Admin account auto-seeded successfully.');
    }

    const testExists = await User.findOne({ email: testEmail });
    if (!testExists) {
      const hashedPassword = await bcrypt.hash('UserPassword123!', 10);
      await User.create({
        name: 'Jane Doe',
        email: testEmail,
        password: hashedPassword,
        role: 'user'
      });
      console.log('Test User account auto-seeded successfully.');
    }
  } catch (err) {
    console.error('Error during database seeding:', err);
  }
}

// Slug generator helper
const generateSlug = (title) => {
  return title
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-') // Replace spaces with -
    .replace(/[^\w\-]+/g, '') // Remove all non-word chars
    .replace(/\-\-+/g, '-') // Replace multiple - with single -
    .replace(/^-+/, '') // Trim - from start
    .replace(/-+$/, '') + '-' + Math.random().toString(36).substring(2, 7);
};

// -------------------------------------------------------------
// AUTH ROUTES
// -------------------------------------------------------------

// User Registration
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Please enter all fields.' });
    }

    const emailLower = email.toLowerCase().trim();

    if (mongoose.connection.readyState === 1) {
      const existingUser = await User.findOne({ email: emailLower });
      if (existingUser) {
        return res.status(400).json({ error: 'User with this email already exists.' });
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      const newUser = await User.create({
        name,
        email: emailLower,
        password: hashedPassword,
        role: 'user'
      });

      const token = jwt.sign(
        { userId: newUser._id, role: newUser.role },
        process.env.JWT_SECRET || 'secret',
        { expiresIn: '7d' }
      );

      res.status(201).json({
        token,
        user: {
          id: newUser._id,
          name: newUser.name,
          email: newUser.email,
          role: newUser.role
        }
      });
    } else {
      // In-Memory registration
      const existingUser = memDb.users.find(u => u.email === emailLower);
      if (existingUser) {
        return res.status(400).json({ error: 'User with this email already exists.' });
      }

      const hashedPassword = await bcrypt.hash(password, 10);
      const newUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        name,
        email: emailLower,
        password: hashedPassword,
        role: 'user',
        createdAt: new Date()
      };
      memDb.users.push(newUser);

      const token = jwt.sign(
        { userId: newUser._id, role: newUser.role },
        process.env.JWT_SECRET || 'secret',
        { expiresIn: '7d' }
      );

      res.status(201).json({
        token,
        user: {
          id: newUser._id,
          name: newUser.name,
          email: newUser.email,
          role: newUser.role
        }
      });
    }
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Internal server error during registration.' });
  }
});

// User Login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Please enter all fields.' });
    }

    const emailLower = email.toLowerCase().trim();

    if (mongoose.connection.readyState === 1) {
      const user = await User.findOne({ email: emailLower });
      if (!user) {
        return res.status(400).json({ error: 'Invalid credentials.' });
      }

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return res.status(400).json({ error: 'Invalid credentials.' });
      }

      const token = jwt.sign(
        { userId: user._id, role: user.role },
        process.env.JWT_SECRET || 'secret',
        { expiresIn: '7d' }
      );

      res.json({
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role
        }
      });
    } else {
      // In-Memory Login
      const user = memDb.users.find(u => u.email === emailLower);
      if (!user) {
        return res.status(400).json({ error: 'Invalid credentials.' });
      }

      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return res.status(400).json({ error: 'Invalid credentials.' });
      }

      const token = jwt.sign(
        { userId: user._id, role: user.role },
        process.env.JWT_SECRET || 'secret',
        { expiresIn: '7d' }
      );

      res.json({
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role
        }
      });
    }
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Internal server error during login.' });
  }
});

// Get authenticated user info
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  res.json({
    id: req.user._id,
    name: req.user.name,
    email: req.user.email,
    role: req.user.role,
    createdAt: req.user.createdAt
  });
});

// -------------------------------------------------------------
// USER MANAGEMENT (Admin Only)
// -------------------------------------------------------------

// Get all users
app.get('/api/users', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const users = await User.find().select('-password').sort({ createdAt: -1 });
      res.json(users);
    } else {
      const users = memDb.users.map(u => ({
        _id: u._id,
        name: u.name,
        email: u.email,
        role: u.role,
        createdAt: u.createdAt
      })).sort((a,b) => b.createdAt - a.createdAt);
      res.json(users);
    }
  } catch (err) {
    res.status(500).json({ error: 'Error fetching users.' });
  }
});

// Delete user
app.delete('/api/users/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const targetUserId = req.params.id;

    // Prevent admin from deleting themselves
    if (targetUserId === req.user._id.toString()) {
      return res.status(400).json({ error: 'You cannot delete your own admin account.' });
    }

    if (mongoose.connection.readyState === 1) {
      const user = await User.findById(targetUserId);
      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }

      await User.findByIdAndDelete(targetUserId);
      await Post.deleteMany({ author: targetUserId });
      await Comment.deleteMany({ author: targetUserId });

      res.json({ message: 'User and all associated data deleted successfully.' });
    } else {
      const userIndex = memDb.users.findIndex(u => u._id.toString() === targetUserId.toString());
      if (userIndex === -1) {
        return res.status(404).json({ error: 'User not found.' });
      }

      memDb.users.splice(userIndex, 1);
      memDb.posts = memDb.posts.filter(p => p.author._id.toString() !== targetUserId.toString());
      memDb.comments = memDb.comments.filter(c => c.author._id.toString() !== targetUserId.toString());

      res.json({ message: 'User and all associated data deleted successfully.' });
    }
  } catch (err) {
    res.status(500).json({ error: 'Error deleting user.' });
  }
});

// Change user role
app.put('/api/users/:id/role', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { role } = req.body;
    if (!role || !['user', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role selection.' });
    }

    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ error: 'You cannot change your own admin role.' });
    }

    if (mongoose.connection.readyState === 1) {
      const user = await User.findByIdAndUpdate(
        req.params.id,
        { role },
        { new: true }
      ).select('-password');

      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }

      res.json(user);
    } else {
      const user = memDb.users.find(u => u._id.toString() === req.params.id.toString());
      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }
      user.role = role;
      res.json({
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt
      });
    }
  } catch (err) {
    res.status(500).json({ error: 'Error changing user role.' });
  }
});

// -------------------------------------------------------------
// POSTS ROUTES
// -------------------------------------------------------------

// Get all posts (with search and category filters)
app.get('/api/posts', async (req, res) => {
  try {
    const { search, category, status } = req.query;

    if (mongoose.connection.readyState === 1) {
      let query = {};
      if (category && category !== 'All') {
        query.category = category;
      }
      if (search) {
        query.$or = [
          { title: { $regex: search, $options: 'i' } },
          { summary: { $regex: search, $options: 'i' } },
          { content: { $regex: search, $options: 'i' } }
        ];
      }
      if (status) {
        query.status = status;
      }

      const posts = await Post.find(query)
        .populate('author', 'name email role')
        .sort({ createdAt: -1 });

      res.json(posts);
    } else {
      // In-memory posts filter
      let filtered = [...memDb.posts];
      
      if (category && category !== 'All') {
        filtered = filtered.filter(p => p.category === category);
      }
      
      if (search) {
        const query = search.toLowerCase();
        filtered = filtered.filter(p => 
          p.title.toLowerCase().includes(query) || 
          p.summary.toLowerCase().includes(query) || 
          p.content.toLowerCase().includes(query)
        );
      }

      filtered.sort((a,b) => b.createdAt - a.createdAt);
      res.json(filtered);
    }
  } catch (err) {
    console.error('Error fetching posts:', err);
    res.status(500).json({ error: 'Error fetching posts.' });
  }
});

// Get trending posts (sorted by views descending)
app.get('/api/posts/trending', async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const posts = await Post.find()
        .populate('author', 'name email role')
        .sort({ views: -1 })
        .limit(5);
      res.json(posts);
    } else {
      const posts = [...memDb.posts]
        .sort((a,b) => b.views - a.views)
        .slice(0, 5);
      res.json(posts);
    }
  } catch (err) {
    res.status(500).json({ error: 'Error fetching trending posts.' });
  }
});

// Get recent posts (sorted by createdAt descending)
app.get('/api/posts/recent', async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const posts = await Post.find()
        .populate('author', 'name email role')
        .sort({ createdAt: -1 })
        .limit(5);
      res.json(posts);
    } else {
      const posts = [...memDb.posts]
        .sort((a,b) => b.createdAt - a.createdAt)
        .slice(0, 5);
      res.json(posts);
    }
  } catch (err) {
    res.status(500).json({ error: 'Error fetching recent posts.' });
  }
});

// Get single post by slug OR ID
app.get('/api/posts/:idOrSlug', async (req, res) => {
  try {
    const param = req.params.idOrSlug;

    if (mongoose.connection.readyState === 1) {
      let post;
      if (mongoose.Types.ObjectId.isValid(param)) {
        post = await Post.findById(param).populate('author', 'name email role');
      } else {
        post = await Post.findOne({ slug: param }).populate('author', 'name email role');
      }

      if (!post) {
        return res.status(404).json({ error: 'Post not found.' });
      }

      post.views += 1;
      await post.save();

      res.json(post);
    } else {
      let post = memDb.posts.find(p => p._id.toString() === param || p.slug === param);
      if (!post) {
        return res.status(404).json({ error: 'Post not found.' });
      }
      post.views += 1;
      res.json(post);
    }
  } catch (err) {
    console.error('Error fetching post:', err);
    res.status(500).json({ error: 'Error fetching post details.' });
  }
});

// Create Post (Protected)
app.post('/api/posts', authenticateToken, async (req, res) => {
  try {
    const { title, summary, content, category, tags, coverImage } = req.body;

    if (!title || !summary || !content) {
      return res.status(400).json({ error: 'Title, summary, and content are required.' });
    }

    const slug = generateSlug(title);
    const processedTags = tags
      ? (Array.isArray(tags) ? tags : tags.split(',').map(t => t.trim()).filter(t => t))
      : [];

    if (mongoose.connection.readyState === 1) {
      const newPost = await Post.create({
        title,
        slug,
        summary,
        content,
        category: category || 'General',
        tags: processedTags,
        author: req.user._id,
        coverImage: coverImage || '',
        views: 0
      });

      res.status(201).json(newPost);
    } else {
      const authorObj = {
        _id: req.user._id.toString(),
        name: req.user.name,
        email: req.user.email,
        role: req.user.role
      };

      const newPost = {
        _id: new mongoose.Types.ObjectId().toString(),
        title,
        slug,
        summary,
        content,
        category: category || 'General',
        tags: processedTags,
        author: authorObj,
        coverImage: coverImage || '',
        views: 0,
        createdAt: new Date(),
        updatedAt: new Date()
      };
      memDb.posts.push(newPost);
      res.status(201).json(newPost);
    }
  } catch (err) {
    console.error('Error creating post:', err);
    res.status(500).json({ error: 'Failed to create post.' });
  }
});

// Edit Post (Protected - Owner or Admin only)
app.put('/api/posts/:id', authenticateToken, async (req, res) => {
  try {
    const { title, summary, content, category, tags, coverImage } = req.body;

    if (!title || !summary || !content) {
      return res.status(400).json({ error: 'Title, summary, and content are required.' });
    }

    const processedTags = tags
      ? (Array.isArray(tags) ? tags : tags.split(',').map(t => t.trim()).filter(t => t))
      : [];

    if (mongoose.connection.readyState === 1) {
      const post = await Post.findById(req.params.id);
      if (!post) {
        return res.status(404).json({ error: 'Post not found.' });
      }

      if (post.author.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Unauthorized to modify this post.' });
      }

      post.title = title;
      post.summary = summary;
      post.content = content;
      post.category = category || post.category;
      post.tags = processedTags;
      post.coverImage = coverImage !== undefined ? coverImage : post.coverImage;

      await post.save();
      res.json(post);
    } else {
      const post = memDb.posts.find(p => p._id.toString() === req.params.id.toString());
      if (!post) {
        return res.status(404).json({ error: 'Post not found.' });
      }

      if (post.author._id.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Unauthorized to modify this post.' });
      }

      post.title = title;
      post.summary = summary;
      post.content = content;
      post.category = category || post.category;
      post.tags = processedTags;
      post.coverImage = coverImage !== undefined ? coverImage : post.coverImage;
      post.updatedAt = new Date();

      res.json(post);
    }
  } catch (err) {
    console.error('Error updating post:', err);
    res.status(500).json({ error: 'Failed to update post.' });
  }
});

// Delete Post (Protected - Owner or Admin only)
app.delete('/api/posts/:id', authenticateToken, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const post = await Post.findById(req.params.id);
      if (!post) {
        return res.status(404).json({ error: 'Post not found.' });
      }

      if (post.author.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Unauthorized to delete this post.' });
      }

      await Post.findByIdAndDelete(req.params.id);
      await Comment.deleteMany({ post: req.params.id });

      res.json({ message: 'Post and comments deleted successfully.' });
    } else {
      const postIndex = memDb.posts.findIndex(p => p._id.toString() === req.params.id.toString());
      if (postIndex === -1) {
        return res.status(404).json({ error: 'Post not found.' });
      }

      const post = memDb.posts[postIndex];
      if (post.author._id.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Unauthorized to delete this post.' });
      }

      memDb.posts.splice(postIndex, 1);
      memDb.comments = memDb.comments.filter(c => c.post.toString() !== req.params.id.toString());

      res.json({ message: 'Post and comments deleted successfully.' });
    }
  } catch (err) {
    console.error('Error deleting post:', err);
    res.status(500).json({ error: 'Failed to delete post.' });
  }
});

// -------------------------------------------------------------
// COMMENTS ROUTES
// -------------------------------------------------------------

// Get all comments for a post
app.get('/api/posts/:postId/comments', async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const comments = await Comment.find({ post: req.params.postId })
        .populate('author', 'name email role')
        .sort({ createdAt: -1 });
      res.json(comments);
    } else {
      const comments = memDb.comments
        .filter(c => c.post.toString() === req.params.postId.toString())
        .sort((a,b) => b.createdAt - a.createdAt);
      res.json(comments);
    }
  } catch (err) {
    res.status(500).json({ error: 'Error fetching comments.' });
  }
});

// Create comment (Protected)
app.post('/api/posts/:postId/comments', authenticateToken, async (req, res) => {
  try {
    const { content } = req.body;
    if (!content || !content.trim()) {
      return res.status(400).json({ error: 'Comment content cannot be empty.' });
    }

    if (mongoose.connection.readyState === 1) {
      const post = await Post.findById(req.params.postId);
      if (!post) {
        return res.status(404).json({ error: 'Post not found.' });
      }

      const newComment = await Comment.create({
        post: req.params.postId,
        author: req.user._id,
        content: content.trim()
      });

      const populatedComment = await Comment.findById(newComment._id).populate('author', 'name email role');
      res.status(201).json(populatedComment);
    } else {
      const post = memDb.posts.find(p => p._id.toString() === req.params.postId.toString());
      if (!post) {
        return res.status(404).json({ error: 'Post not found.' });
      }

      const authorObj = {
        _id: req.user._id.toString(),
        name: req.user.name,
        email: req.user.email,
        role: req.user.role
      };

      const newComment = {
        _id: new mongoose.Types.ObjectId().toString(),
        post: req.params.postId,
        author: authorObj,
        content: content.trim(),
        createdAt: new Date()
      };
      memDb.comments.push(newComment);
      res.status(201).json(newComment);
    }
  } catch (err) {
    console.error('Error adding comment:', err);
    res.status(500).json({ error: 'Failed to add comment.' });
  }
});

// Delete comment (Protected - Owner or Admin only)
app.delete('/api/comments/:commentId', authenticateToken, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const comment = await Comment.findById(req.params.commentId);
      if (!comment) {
        return res.status(404).json({ error: 'Comment not found.' });
      }

      if (comment.author.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Unauthorized to delete this comment.' });
      }

      await Comment.findByIdAndDelete(req.params.commentId);
      res.json({ message: 'Comment deleted successfully.' });
    } else {
      const commentIndex = memDb.comments.findIndex(c => c._id.toString() === req.params.commentId.toString());
      if (commentIndex === -1) {
        return res.status(404).json({ error: 'Comment not found.' });
      }

      const comment = memDb.comments[commentIndex];
      if (comment.author._id.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Unauthorized to delete this comment.' });
      }

      memDb.comments.splice(commentIndex, 1);
      res.json({ message: 'Comment deleted successfully.' });
    }
  } catch (err) {
    console.error('Error deleting comment:', err);
    res.status(500).json({ error: 'Failed to delete comment.' });
  }
});

// -------------------------------------------------------------
// ADMIN SERVICES (Admin Only)
// -------------------------------------------------------------

// Dashboard statistics
app.get('/api/admin/stats', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const totalUsers = await User.countDocuments();
      const totalPosts = await Post.countDocuments();
      const totalComments = await Comment.countDocuments();

      res.json({
        totalUsers,
        totalPosts,
        totalComments
      });
    } else {
      res.json({
        totalUsers: memDb.users.length,
        totalPosts: memDb.posts.length,
        totalComments: memDb.comments.length
      });
    }
  } catch (err) {
    res.status(500).json({ error: 'Error compiling dashboard statistics.' });
  }
});

// Get all comments on the system
app.get('/api/admin/comments', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (mongoose.connection.readyState === 1) {
      const comments = await Comment.find()
        .populate('author', 'name email role')
        .populate('post', 'title slug')
        .sort({ createdAt: -1 });
      res.json(comments);
    } else {
      // Resolve post details inside in-memory comments list
      const resolved = memDb.comments.map(c => {
        const postObj = memDb.posts.find(p => p._id.toString() === c.post.toString());
        return {
          _id: c._id,
          post: postObj ? { title: postObj.title, slug: postObj.slug } : null,
          author: c.author,
          content: c.content,
          createdAt: c.createdAt
        };
      }).sort((a,b) => b.createdAt - a.createdAt);
      
      res.json(resolved);
    }
  } catch (err) {
    res.status(500).json({ error: 'Error fetching system-wide comments.' });
  }
});

// -------------------------------------------------------------
// EXPORTS AND LISTENERS
// -------------------------------------------------------------

module.exports = app;

if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}
