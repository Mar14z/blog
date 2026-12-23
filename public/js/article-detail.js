class ArticleDetail {
    constructor() {
        this.slug = this.getArticleSlug();
        this.cursorObserver = null;
        this.init();
    }

    init() {
        // 正文、连载目录、上下篇和 SEO Meta 已由服务端 SSR 渲染完成，
        // 前端仅负责交互增强：目录、进度条、阅读量上报与相关文章。
        this.initToC();
        this.initReadingProgress();
        this.initCursor();

        if (!this.slug) return;
        this.recordView();
        this.loadRelatedArticles();
    }

    initToC() {
        const content = document.querySelector('.article-content');
        const tocList = document.getElementById('tocList');
        if (!content || !tocList) return;

        const headings = content.querySelectorAll('h2, h3');
        if (headings.length === 0) {
            document.getElementById('articleToc')?.remove();
            return;
        }

        tocList.innerHTML = '';
        headings.forEach((heading, index) => {
            const id = `heading-${index}`;
            heading.id = id;

            const li = document.createElement('li');
            li.className = `toc-item ${heading.tagName === 'H3' ? 'toc-item-h3' : ''}`;

            const a = document.createElement('a');
            a.href = `#${id}`;
            a.className = 'toc-link';
            a.textContent = heading.textContent;

            a.addEventListener('click', (e) => {
                e.preventDefault();
                heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });

            li.appendChild(a);
            tocList.appendChild(li);
        });

        this.observeToC(headings);
    }

    observeToC(headings) {
        const observer = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                const id = entry.target.id;
                const link = document.querySelector(`.toc-link[href="#${id}"]`);
                if (link && entry.isIntersecting) {
                    document.querySelectorAll('.toc-link.active').forEach(l => l.classList.remove('active'));
                    link.classList.add('active');
                }
            });
        }, { rootMargin: '-80px 0px -70% 0px' });

        headings.forEach(heading => observer.observe(heading));
    }

    initReadingProgress() {
        const progressBar = document.getElementById('readingProgress');
        if (!progressBar) return;

        const updateProgress = throttle(() => {
            const scrollTop = window.scrollY;
            const docHeight = document.documentElement.scrollHeight - window.innerHeight;
            if (docHeight > 0) {
                progressBar.style.width = ((scrollTop / docHeight) * 100) + '%';
            }
        }, 16);

        window.addEventListener('scroll', updateProgress);
    }

    getArticleSlug() {
        const params = new URLSearchParams(window.location.search);
        return params.get('slug') || '';
    }

    async recordView() {
        try {
            const response = await fetch(`${API_BASE}/articles/${encodeURIComponent(this.slug)}/view`, {
                method: 'POST'
            });
            const data = await response.json();
            if (data.code === 200 && data.data && typeof data.data.viewCount === 'number') {
                const viewsEl = document.getElementById('articleViews');
                if (viewsEl) viewsEl.textContent = `${data.data.viewCount} 次`;
            }
        } catch (error) {
            console.error('上报阅读量失败:', error);
        }
    }

    initCursor() {
        const cursor = document.querySelector('.cursor');
        const cursorFollower = document.querySelector('.cursor-follower');
        if (!cursor || !cursorFollower) return;

        let mouseX = 0, mouseY = 0;
        let followerX = 0, followerY = 0;

        const updateCursor = (e) => {
            mouseX = e.clientX;
            mouseY = e.clientY;
            cursor.style.left = mouseX + 'px';
            cursor.style.top = mouseY + 'px';
        };

        document.addEventListener('mousemove', updateCursor);

        const animateFollower = () => {
            followerX += (mouseX - followerX) * 0.15;
            followerY += (mouseY - followerY) * 0.15;
            cursorFollower.style.left = followerX + 'px';
            cursorFollower.style.top = followerY + 'px';
            this.cursorFrameId = requestAnimationFrame(animateFollower);
        };
        animateFollower();

        const hoverElements = document.querySelectorAll('a, button');
        hoverElements.forEach(el => {
            el.addEventListener('mouseenter', () => document.body.classList.add('hovering'));
            el.addEventListener('mouseleave', () => document.body.classList.remove('hovering'));
        });
    }

    async loadRelatedArticles() {
        try {
            const response = await fetch(`${API_BASE}/articles/${encodeURIComponent(this.slug)}/related`);
            const data = await response.json();
            if (data.code === 200 && Array.isArray(data.data) && data.data.length > 0) {
                this.renderRelated(data.data);
            }
        } catch (error) {
            console.error('加载相关文章失败:', error);
        }
    }

    renderRelated(articles) {
        const container = document.createElement('section');
        container.className = 'related-articles';
        container.innerHTML = `
            <h3 class="related-title">相关文章</h3>
            <div class="related-grid">
                ${articles.map(a => `
                    <a href="/article?slug=${encodeURIComponent(a.slug)}" class="related-card">
                        <span class="related-category">${escapeHtml(a.category)}</span>
                        <h4 class="related-card-title">${escapeHtml(a.title)}</h4>
                        <span class="related-date">${formatDate(a.publishedAt || a.createdAt)}</span>
                    </a>
                `).join('')}
            </div>
        `;

        const articleContent = document.querySelector('.article-content');
        if (articleContent) {
            articleContent.after(container);
        }
    }

    destroy() {
        if (this.cursorFrameId) {
            cancelAnimationFrame(this.cursorFrameId);
        }
        if (this.cursorObserver) {
            this.cursorObserver.disconnect();
        }
    }
}

function shareToWeibo() {
    const url = encodeURIComponent(window.location.href);
    const title = encodeURIComponent(document.title);
    window.open(`http://service.weibo.com/share/share.php?url=${url}&title=${title}`, '_blank');
}

function copyLink() {
    navigator.clipboard.writeText(window.location.href).then(() => {
        showToast('链接已复制到剪贴板', 'success');
    }).catch(() => {
        showToast('复制失败，请手动复制', 'error');
    });
}

// 图表页会上报自身高度，父页面校验同源后调整 iframe，避免出现内外双滚动条
window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.type !== 'diagram-height' || !Number.isFinite(data.height)) return;
    document.querySelectorAll('.diagram-embed iframe').forEach(frame => {
        if (frame.contentWindow === event.source) {
            frame.style.height = `${data.height}px`;
        }
    });
});

document.addEventListener('DOMContentLoaded', () => {
    new ArticleDetail();
});
