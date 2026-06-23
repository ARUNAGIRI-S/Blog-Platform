const API_BASE = '/api';

// Token Management
function getToken() {
  return localStorage.getItem('blog_auth_token');
}

function setToken(token) {
  localStorage.setItem('blog_auth_token', token);
}

function removeToken() {
  localStorage.removeItem('blog_auth_token');
}

function getUser() {
  const userStr = localStorage.getItem('blog_user');
  if (!userStr) return null;
  try {
    return JSON.parse(userStr);
  } catch (e) {
    return null;
  }
}

function setUser(user) {
  localStorage.setItem('blog_user', JSON.stringify(user));
}

function removeUser() {
  localStorage.removeItem('blog_user');
}

function isTokenExpired(token) {
  if (!token) return true;
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(atob(base64).split('').map(function(c) {
      return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));
    const payload = JSON.parse(jsonPayload);
    if (payload.exp && Date.now() >= payload.exp * 1000) {
      return true;
    }
    return false;
  } catch (e) {
    return true;
  }
}

function isAuthenticated() {
  const token = getToken();
  return token && !isTokenExpired(token);
}

// Request Helper
async function request(endpoint, options = {}) {
  const headers = { ...options.headers };
  const token = getToken();

  if (token) {
    if (isTokenExpired(token)) {
      // Clear session if token has expired
      logout();
      if (!window.location.pathname.endsWith('login.html') && !window.location.pathname.endsWith('index.html') && window.location.pathname !== '/' && !window.location.pathname.endsWith('post.html')) {
        window.location.href = '/login.html?expired=true';
        return;
      }
    } else {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  // Set default content type
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    if (typeof options.body !== 'string') {
      options.body = JSON.stringify(options.body);
    }
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    // If unauthorized or forbidden, log out and redirect to login page (if protected)
    if (response.status === 401 || response.status === 403) {
      logout();
      const protectedPages = ['admin.html', 'create-post.html', 'edit-post.html', 'profile.html'];
      const currentPage = window.location.pathname.split('/').pop();
      if (protectedPages.includes(currentPage)) {
        window.location.href = '/login.html?unauthorized=true';
      }
    }
    throw new Error(data.error || 'Something went wrong');
  }

  return data;
}

// Auth API Methods
async function loginAPI(email, password) {
  const data = await request('/auth/login', {
    method: 'POST',
    body: { email, password }
  });
  setToken(data.token);
  setUser(data.user);
  return data;
}

async function registerAPI(name, email, password) {
  const data = await request('/auth/register', {
    method: 'POST',
    body: { name, email, password }
  });
  setToken(data.token);
  setUser(data.user);
  return data;
}

function logout() {
  removeToken();
  removeUser();
}

async function getCurrentUser() {
  return await request('/auth/me');
}

// User Management API
async function getUsers() {
  return await request('/users');
}

async function deleteUser(userId) {
  return await request(`/users/${userId}`, {
    method: 'DELETE'
  });
}

async function updateUserRole(userId, role) {
  return await request(`/users/${userId}/role`, {
    method: 'PUT',
    body: { role }
  });
}

// Posts API Methods
async function getPosts(filters = {}) {
  const params = new URLSearchParams();
  if (filters.search) params.append('search', filters.search);
  if (filters.category) params.append('category', filters.category);
  if (filters.status) params.append('status', filters.status);
  
  const queryStr = params.toString() ? `?${params.toString()}` : '';
  return await request(`/posts${queryStr}`);
}

async function getTrendingPosts() {
  return await request('/posts/trending');
}

async function getRecentPosts() {
  return await request('/posts/recent');
}

async function getPost(idOrSlug) {
  return await request(`/posts/${idOrSlug}`);
}

async function createPost(postData) {
  return await request('/posts', {
    method: 'POST',
    body: postData
  });
}

async function updatePost(postId, postData) {
  return await request(`/posts/${postId}`, {
    method: 'PUT',
    body: postData
  });
}

async function deletePost(postId) {
  return await request(`/posts/${postId}`, {
    method: 'DELETE'
  });
}

// Comments API Methods
async function getComments(postId) {
  return await request(`/posts/${postId}/comments`);
}

async function createComment(postId, content) {
  return await request(`/posts/${postId}/comments`, {
    method: 'POST',
    body: { content }
  });
}

async function deleteComment(commentId) {
  return await request(`/comments/${commentId}`, {
    method: 'DELETE'
  });
}

// Admin Panel Methods
async function getAdminStats() {
  return await request('/admin/stats');
}

async function getAdminComments() {
  return await request('/admin/comments');
}

// Universal UI Helper: Toast Messages
function showToast(message, type = 'success') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  
  const icon = type === 'success' ? 'fa-circle-check' : 'fa-circle-xmark';
  toast.innerHTML = `
    <i class="fa-solid ${icon}"></i>
    <span>${message}</span>
  `;

  container.appendChild(toast);

  // Remove toast after 4 seconds
  setTimeout(() => {
    toast.style.animation = 'slideIn 0.3s reverse forwards';
    setTimeout(() => {
      toast.remove();
    }, 300);
  }, 4000);
}

// Header Navigation Renderer
function renderNavbar() {
  const user = getUser();
  const navContainer = document.querySelector('.nav-container');
  if (!navContainer) return;

  let authLinks = '';
  if (user) {
    const isCtrlAdmin = user.role === 'admin';
    authLinks = `
      <a href="/index.html" class="nav-link">Home</a>
      ${isCtrlAdmin ? '<a href="/admin.html" class="nav-link"><i class="fa-solid fa-gauge mr-2"></i>Admin</a>' : ''}
      <a href="/create-post.html" class="nav-link"><i class="fa-solid fa-pen-to-square mr-2"></i>Write</a>
      <div class="nav-user">
        <a href="/profile.html" class="nav-avatar" title="View Profile">${user.name.charAt(0).toUpperCase()}</a>
        <button onclick="handleNavLogout()" class="nav-btn nav-btn-outline">Logout</button>
      </div>
    `;
  } else {
    authLinks = `
      <a href="/index.html" class="nav-link">Home</a>
      <a href="/login.html" class="nav-btn nav-btn-outline">Login</a>
      <a href="/register.html" class="nav-btn nav-btn-primary">Register</a>
    `;
  }

  navContainer.innerHTML = `
    <a href="/index.html" class="brand-logo">
      <i class="fa-solid fa-feather-pointed"></i>
      <span>VibeScribe</span>
    </a>
    <button class="nav-menu-btn" onclick="toggleMobileMenu()">
      <i class="fa-solid fa-bars"></i>
    </button>
    <div class="nav-links" id="nav-links">
      ${authLinks}
    </div>
  `;

  // Highlight active page
  const currentPath = window.location.pathname.split('/').pop() || 'index.html';
  const links = document.querySelectorAll('.nav-link');
  links.forEach(link => {
    const href = link.getAttribute('href');
    if (href === currentPath || (currentPath === 'index.html' && href === '/index.html')) {
      link.classList.add('active');
    }
  });
}

function toggleMobileMenu() {
  const navLinks = document.getElementById('nav-links');
  if (navLinks) {
    navLinks.classList.toggle('active');
  }
}

function handleNavLogout() {
  logout();
  showToast('Logged out successfully!');
  setTimeout(() => {
    window.location.href = '/index.html';
  }, 1000);
}

// Handle FontAwesome loading
(function loadFontAwesome() {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css';
  document.head.appendChild(link);
})();
