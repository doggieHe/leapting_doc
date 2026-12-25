(() => {
    'use strict';

    const REPO = 'doggieHe/leapting_doc';
    const BRANCH = 'main';
    const API_URL = `https://api.github.com/repos/${REPO}/git/trees/${encodeURIComponent(BRANCH)}?recursive=1`;
    const CACHE_KEY = 'leapting-doc-tree-v2';
    const CACHE_TTL = 5 * 60 * 1000;
    const THEME_KEY = 'leapting-doc-theme';
    const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';

    const TOP_ORDER = ['文档集', '测试集', '训练集', '设备集', '证书集', '验证集'];
    const CATEGORY_PRESETS = {
        '文档集': { icon: 'book-open', tone: 'blue' },
        '测试集': { icon: 'clipboard-check', tone: 'teal' },
        '训练集': { icon: 'graduation-cap', tone: 'amber' },
        '设备集': { icon: 'cpu', tone: 'violet' },
        '证书集': { icon: 'award', tone: 'rose' },
        '验证集': { icon: 'badge-check', tone: 'green' }
    };
    const FALLBACK_TONES = ['blue', 'teal', 'amber', 'violet', 'rose', 'green'];

    const FILE_META = {
        pdf: { label: 'PDF 文档', icon: 'file-text' },
        image: { label: '图片', icon: 'image' },
        video: { label: '视频', icon: 'video' },
        excel: { label: '表格文件', icon: 'table' },
        word: { label: '办公文档', icon: 'file-text' },
        markdown: { label: 'Markdown 文档', icon: 'hash' },
        text: { label: '文本文件', icon: 'file-text' },
        other: { label: '文件', icon: 'file' }
    };

    const TYPE_BY_EXT = new Map();
    [
        ['image', ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif']],
        ['video', ['mp4', 'webm', 'mov', 'avi', 'mkv', 'm4v']],
        ['pdf', ['pdf']],
        ['excel', ['xls', 'xlsx', 'csv']],
        ['word', ['doc', 'docx', 'ppt', 'pptx']],
        ['markdown', ['md', 'markdown']],
        ['text', ['txt', 'log', 'conf', 'ini', 'json', 'yaml', 'yml']]
    ].forEach(([type, extensions]) => {
        extensions.forEach((extension) => TYPE_BY_EXT.set(extension, type));
    });

    const els = {
        sidebar: document.getElementById('fileSidebar'),
        sidebarClose: document.getElementById('sidebarClose'),
        sidebarBackdrop: document.getElementById('sidebarBackdrop'),
        sidebarFoot: document.getElementById('sidebarFoot'),
        footSize: document.getElementById('footSize'),
        fileSearch: document.getElementById('fileSearch'),
        searchKbd: document.getElementById('searchKbd'),
        clearSearch: document.getElementById('clearSearch'),
        treeSummary: document.getElementById('treeSummary'),
        fileTree: document.getElementById('fileTree'),
        refreshButton: document.getElementById('refreshButton'),
        themeToggle: document.getElementById('themeToggle'),
        themeColorMeta: document.getElementById('themeColorMeta'),
        directoryButton: document.getElementById('directoryButton'),
        breadcrumbList: document.getElementById('breadcrumbList'),
        statusDot: document.getElementById('statusDot'),
        statusText: document.getElementById('statusText'),
        previewHeader: document.getElementById('previewHeader'),
        previewBadge: document.getElementById('previewBadge'),
        previewBadgeIcon: document.getElementById('previewBadgeIcon'),
        fileName: document.getElementById('fileName'),
        fileMeta: document.getElementById('fileMeta'),
        downloadButton: document.getElementById('downloadButton'),
        previewContent: document.getElementById('previewContent'),
        homeView: document.getElementById('homeView'),
        fileView: document.getElementById('fileView'),
        categoryGrid: document.getElementById('categoryGrid'),
        statCategories: document.getElementById('statCategories'),
        statFiles: document.getElementById('statFiles'),
        statSize: document.getElementById('statSize'),
        toast: document.getElementById('toast'),
        liveRegion: document.getElementById('liveRegion')
    };

    const state = {
        library: null,
        rootFolders: [],
        flatFiles: [],
        filesByPath: new Map(),
        loading: true,
        error: null,
        requestPending: false,
        refreshedAt: 0,
        truncated: false,
        selectedFile: null,
        query: '',
        expandedPaths: new Set(),
        renderToken: 0,
        previewAbort: null,
        pdfContext: null,
        pdfLoadingTask: null,
        currentPdf: null,
        sidebarOpen: false,
        sidebarOpener: null,
        toastTimer: 0
    };

    const compactQuery = window.matchMedia('(max-width: 959px)');
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    /* ---------- Small helpers ---------- */

    function iconSvg(name, extraClass = '') {
        const className = extraClass ? `icon ${extraClass}` : 'icon';
        return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
    }

    function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let value = bytes;
        let index = 0;
        while (value >= 1024 && index < units.length - 1) {
            value /= 1024;
            index += 1;
        }
        const maximumFractionDigits = index === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
        return `${value.toLocaleString('zh-CN', { maximumFractionDigits, minimumFractionDigits: 0 })} ${units[index]}`;
    }

    function formatCount(value) {
        return Number(value || 0).toLocaleString('zh-CN');
    }

    function getFileType(fileName) {
        const baseName = String(fileName).split('/').pop() || '';
        const dot = baseName.lastIndexOf('.');
        const extension = dot > 0 ? baseName.slice(dot + 1).toLowerCase() : '';
        return TYPE_BY_EXT.get(extension) || 'other';
    }

    function getParentPath(path) {
        const slash = path.lastIndexOf('/');
        return slash >= 0 ? path.slice(0, slash) : '';
    }

    function fileUrl(path) {
        return './' + path.split('/').map((segment) => encodeURIComponent(segment)).join('/');
    }

    function scrollBehavior() {
        return prefersReducedMotion.matches ? 'auto' : 'smooth';
    }

    function announce(message) {
        if (!els.liveRegion) return;
        els.liveRegion.textContent = '';
        window.setTimeout(() => {
            els.liveRegion.textContent = message;
        }, 30);
    }

    function showToast(message) {
        if (!els.toast) return;
        els.toast.textContent = message;
        els.toast.classList.add('is-visible');
        window.clearTimeout(state.toastTimer);
        state.toastTimer = window.setTimeout(() => {
            els.toast.classList.remove('is-visible');
            state.toastTimer = 0;
        }, 2800);
    }

    function isEditableElement(element) {
        if (!(element instanceof Element)) return false;
        const tag = element.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable;
    }

    /* ---------- Repository manifest ---------- */

    function buildLibrary(entries) {
        const directories = new Map();
        const root = { type: 'dir', name: '', path: '', depth: 0, children: [], parent: null };
        directories.set('', root);

        function ensureDirectory(path) {
            if (directories.has(path)) return directories.get(path);
            const slash = path.lastIndexOf('/');
            const parentPath = slash >= 0 ? path.slice(0, slash) : '';
            const name = slash >= 0 ? path.slice(slash + 1) : path;
            const parent = ensureDirectory(parentPath);
            const node = { type: 'dir', name, path, depth: parent.depth + 1, children: [], parent };
            directories.set(path, node);
            parent.children.push(node);
            return node;
        }

        for (const entry of entries) {
            if (entry && entry.type === 'tree' && typeof entry.path === 'string') {
                ensureDirectory(entry.path);
            }
        }

        for (const entry of entries) {
            if (!entry || entry.type !== 'blob' || typeof entry.path !== 'string') continue;
            const slash = entry.path.lastIndexOf('/');
            // Root-level files belong to the site itself, not to the document library.
            if (slash < 0) continue;
            const parentPath = entry.path.slice(0, slash);
            const name = entry.path.slice(slash + 1);
            if (!name) continue;
            const parent = ensureDirectory(parentPath);
            const fileType = getFileType(name);
            parent.children.push({
                type: 'file',
                name,
                path: entry.path,
                size: Number.isFinite(entry.size) ? entry.size : 0,
                fileType
            });
        }

        root.children.sort((a, b) => {
            const aIndex = TOP_ORDER.indexOf(a.name);
            const bIndex = TOP_ORDER.indexOf(b.name);
            if (aIndex !== -1 || bIndex !== -1) {
                if (aIndex === -1) return 1;
                if (bIndex === -1) return -1;
                return aIndex - bIndex;
            }
            return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
        });

        const flatFiles = [];

        function finalize(directory) {
            const folders = [];
            const files = [];
            for (const child of directory.children) {
                if (child.type === 'dir') {
                    finalize(child);
                    folders.push(child);
                } else {
                    files.push(child);
                }
            }
            folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }));
            files.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }));
            directory.children = folders.concat(files);

            let fileCount = 0;
            let totalBytes = 0;
            let folderCount = 0;
            for (const child of directory.children) {
                if (child.type === 'dir') {
                    fileCount += child.fileCount;
                    totalBytes += child.totalBytes;
                    folderCount += 1 + child.folderCount;
                } else {
                    fileCount += 1;
                    totalBytes += child.size;
                    flatFiles.push(child);
                }
            }
            directory.fileCount = fileCount;
            directory.totalBytes = totalBytes;
            directory.folderCount = folderCount;
        }

        for (const folder of root.children) finalize(folder);
        root.fileCount = root.children.reduce((sum, folder) => sum + folder.fileCount, 0);
        root.totalBytes = root.children.reduce((sum, folder) => sum + folder.totalBytes, 0);
        root.folderCount = root.children.reduce((sum, folder) => sum + 1 + folder.folderCount, 0);

        for (const file of flatFiles) {
            file.nameLower = file.name.toLocaleLowerCase('zh-CN');
            file.pathLower = file.path.toLocaleLowerCase('zh-CN');
        }

        return {
            root,
            files: flatFiles,
            filesByPath: new Map(flatFiles.map((file) => [file.path, file]))
        };
    }

    function readCache() {
        try {
            const raw = window.sessionStorage.getItem(CACHE_KEY);
            if (!raw) return null;
            const cached = JSON.parse(raw);
            if (!cached || cached.version !== 2 || !Array.isArray(cached.entries)) return null;
            if (!Number.isFinite(cached.fetchedAt) || Date.now() - cached.fetchedAt > CACHE_TTL) return null;
            return cached;
        } catch (error) {
            return null;
        }
    }

    function writeCache(entries, fetchedAt) {
        try {
            window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ version: 2, fetchedAt, entries }));
        } catch (error) {
            // Storage can be unavailable in private or restricted contexts; the page still works online.
        }
    }

    async function fetchLibraryTree() {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 20000);
        let response;
        try {
            try {
                response = await fetch(API_URL, {
                    headers: { Accept: 'application/vnd.github+json' },
                    cache: 'no-store',
                    signal: controller.signal
                });
            } catch (error) {
                if (error && error.name === 'AbortError') {
                    throw new Error('读取资料目录超时，请检查网络后重试。');
                }
                throw new Error('无法连接 GitHub，请检查网络后重试。');
            }

            if (!response.ok) {
                let body = null;
                try {
                    body = await response.json();
                } catch (error) {
                    body = null;
                }
                let message;
                if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
                    const resetAt = Number(response.headers.get('x-ratelimit-reset'));
                    if (Number.isFinite(resetAt) && resetAt > 0) {
                        const time = new Date(resetAt * 1000).toLocaleTimeString('zh-CN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false
                        });
                        message = `GitHub 访问次数已达上限，预计 ${time} 恢复，请稍后重试。`;
                    } else {
                        message = 'GitHub 访问次数已达上限，请稍后重试。';
                    }
                } else if (response.status === 404) {
                    message = '未找到资料仓库，请检查仓库地址。';
                } else if (response.status >= 500) {
                    message = `GitHub 服务暂时不可用（${response.status}），请稍后重试。`;
                } else {
                    const detail = body && body.message ? `：${body.message}` : '';
                    message = `读取资料目录失败（GitHub API ${response.status}）${detail}`;
                }
                throw new Error(message);
            }

            let data;
            try {
                data = await response.json();
            } catch (error) {
                throw new Error('GitHub 返回了无法解析的数据，请稍后重试。');
            }
            if (!data || !Array.isArray(data.tree)) {
                throw new Error('GitHub 返回的目录数据格式异常。');
            }
            return {
                entries: data.tree,
                sha: data.sha || '',
                truncated: Boolean(data.truncated),
                fetchedAt: Date.now()
            };
        } finally {
            window.clearTimeout(timer);
        }
    }

    /* ---------- Dashboard rendering ---------- */

    function renderDashboard() {
        renderStats();
        renderCategories();
        renderTreeArea();
        renderBreadcrumb();
        renderStatus();
    }

    function renderStats() {
        const library = state.library;
        els.statCategories.textContent = library ? formatCount(state.rootFolders.length) : '—';
        els.statFiles.textContent = library ? formatCount(library.root.fileCount) : '—';
        els.statSize.textContent = library ? formatBytes(library.root.totalBytes) : '—';
        els.sidebarFoot.hidden = !library;
        if (library) els.footSize.textContent = formatBytes(library.root.totalBytes);
    }

    function renderCategories() {
        const grid = els.categoryGrid;
        grid.replaceChildren();

        if (!state.library) {
            if (state.loading) {
                grid.setAttribute('aria-busy', 'true');
                for (let index = 0; index < 6; index += 1) {
                    const card = document.createElement('div');
                    card.className = 'category-card category-card--skeleton';
                    card.setAttribute('aria-hidden', 'true');
                    card.innerHTML = '<span class="skeleton skeleton-icon"></span><span class="skeleton-copy"><span class="skeleton skeleton-title"></span><span class="skeleton skeleton-caption"></span></span>';
                    grid.appendChild(card);
                }
                return;
            }
            grid.setAttribute('aria-busy', 'false');
            if (state.error) {
                grid.appendChild(buildHomeError(state.error));
                return;
            }
            return;
        }

        grid.setAttribute('aria-busy', 'false');
        if (!state.rootFolders.length) {
            grid.appendChild(buildHomeEmpty());
            return;
        }

        state.rootFolders.forEach((folder, index) => {
            const preset = CATEGORY_PRESETS[folder.name] || {
                icon: 'folder',
                tone: FALLBACK_TONES[index % FALLBACK_TONES.length]
            };
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `category-card tone-${preset.tone}`;
            button.dataset.path = folder.path;
            button.title = `打开 ${folder.name} 文件目录`;
            button.setAttribute('aria-label', `${folder.name}，${folder.fileCount} 个文件`);
            button.innerHTML = `
                <span class="category-icon" aria-hidden="true">${iconSvg(preset.icon)}</span>
                <span class="category-copy">
                    <span class="category-name"></span>
                    <span class="category-count"></span>
                </span>
                <span class="category-arrow" aria-hidden="true">${iconSvg('arrow-up-right')}</span>
            `;
            button.querySelector('.category-name').textContent = folder.name;
            button.querySelector('.category-count').textContent = `${formatCount(folder.fileCount)} 个文件`;
            button.addEventListener('click', () => openCategory(folder.path, button));
            grid.appendChild(button);
        });
    }

    function buildHomeError(error) {
        const box = document.createElement('div');
        box.className = 'home-error';
        box.setAttribute('role', 'alert');
        box.innerHTML = `
            <span class="home-error__icon" aria-hidden="true">${iconSvg('alert-triangle')}</span>
            <div class="home-error__copy">
                <h3>无法读取资料目录</h3>
                <p></p>
            </div>
            <button class="button button--primary" type="button" data-action="retry">
                ${iconSvg('refresh')}<span>重新加载</span>
            </button>
        `;
        box.querySelector('p').textContent = error && error.message ? error.message : '请稍后重试。';
        box.querySelector('[data-action="retry"]').addEventListener('click', () => loadLibrary({ force: true }));
        return box;
    }

    function buildHomeEmpty() {
        const box = document.createElement('div');
        box.className = 'home-error';
        box.innerHTML = `
            <span class="home-error__icon" aria-hidden="true">${iconSvg('folder')}</span>
            <div class="home-error__copy">
                <h3>资料库暂时是空的</h3>
                <p>仓库中还没有可浏览的资料分类。上传文件后再刷新目录即可。</p>
            </div>
        `;
        return box;
    }

    function renderStatus() {
        let mode = 'ready';
        let text = state.truncated ? '资料库已就绪（仅显示部分目录）' : '资料库已就绪';
        if (state.requestPending && state.library) {
            mode = 'loading';
            text = '正在刷新资料目录…';
        } else if (state.loading && !state.library) {
            mode = 'loading';
            text = '正在连接资料库…';
        } else if (state.error && !state.library) {
            mode = 'error';
            text = '目录加载失败';
        }
        els.statusDot.className = `status-dot${mode === 'loading' ? ' is-loading' : mode === 'error' ? ' is-error' : ''}`;
        els.statusText.textContent = text;
    }

    function updateRequestUI() {
        els.refreshButton.disabled = state.requestPending;
        els.refreshButton.classList.toggle('is-loading', state.requestPending);
        els.refreshButton.setAttribute('aria-busy', String(state.requestPending));
        renderStatus();
    }

    /* ---------- Sidebar tree & search ---------- */

    function renderTreeArea() {
        const tree = els.fileTree;
        const hasLibrary = Boolean(state.library);
        const busy = state.requestPending || (!hasLibrary && state.loading);
        tree.setAttribute('aria-busy', String(busy));

        if (!hasLibrary) {
            tree.replaceChildren();
            if (state.loading) {
                els.treeSummary.textContent = '正在读取资料目录…';
                renderTreeSkeleton();
            } else if (state.error) {
                els.treeSummary.textContent = '目录加载失败';
                tree.appendChild(buildSidebarError(state.error));
            } else {
                els.treeSummary.textContent = '';
            }
            return;
        }

        if (state.query.trim()) {
            renderSearchResults(state.query);
        } else {
            renderFileTree();
        }
    }

    function renderTreeSkeleton() {
        els.fileTree.innerHTML = Array.from({ length: 6 }, () => (
            '<li class="tree-skeleton" aria-hidden="true"><span class="skeleton skeleton-dot"></span><span class="skeleton skeleton-line"></span></li>'
        )).join('');
    }

    function buildSidebarError(error) {
        const item = document.createElement('li');
        item.className = 'sidebar-state is-error';
        item.setAttribute('role', 'alert');
        item.innerHTML = `
            <span class="sidebar-state__icon" aria-hidden="true">${iconSvg('alert-triangle')}</span>
            <strong>无法加载目录</strong>
            <p></p>
            <button class="button button--primary" type="button" data-action="retry">${iconSvg('refresh')}<span>重新加载</span></button>
        `;
        item.querySelector('p').textContent = error && error.message ? error.message : '请稍后重试。';
        item.querySelector('[data-action="retry"]').addEventListener('click', () => loadLibrary({ force: true }));
        return item;
    }

    function renderFileTree() {
        const tree = els.fileTree;
        tree.replaceChildren();
        const library = state.library;
        els.treeSummary.textContent = `${formatCount(state.rootFolders.length)} 个分类 · ${formatCount(library.root.fileCount)} 个文件`;

        if (!state.rootFolders.length) {
            const empty = document.createElement('li');
            empty.className = 'sidebar-state';
            empty.innerHTML = `
                <span class="sidebar-state__icon" aria-hidden="true">${iconSvg('folder')}</span>
                <strong>暂无分类</strong>
                <p>仓库中还没有可浏览的资料文件夹。</p>
            `;
            tree.appendChild(empty);
            return;
        }

        const fragment = document.createDocumentFragment();
        for (const folder of state.rootFolders) {
            fragment.appendChild(buildFolderItem(folder));
        }
        tree.appendChild(fragment);
    }

    function buildFolderItem(folder) {
        const item = document.createElement('li');
        item.className = 'tree-item';

        const details = document.createElement('details');
        details.className = 'folder';
        details.dataset.path = folder.path;
        details.open = state.expandedPaths.has(folder.path);

        const summary = document.createElement('summary');
        summary.className = 'tree-row folder-row';
        summary.title = `${folder.name}（${folder.fileCount} 个文件）`;
        summary.innerHTML = `
            ${iconSvg('chevron-right', 'tree-chevron')}
            ${iconSvg('folder', 'tree-folder-icon')}
            <span class="tree-name"></span>
            <span class="folder-count"></span>
        `;
        summary.querySelector('.tree-name').textContent = folder.name;
        summary.querySelector('.folder-count').textContent = formatCount(folder.fileCount);
        details.appendChild(summary);

        if (!folder.children.length) {
            const empty = document.createElement('div');
            empty.className = 'folder-empty';
            empty.textContent = '此文件夹为空';
            details.appendChild(empty);
        } else {
            const children = document.createElement('ul');
            children.className = 'tree-children';
            for (const child of folder.children) {
                if (child.type === 'dir') {
                    children.appendChild(buildFolderItem(child));
                } else {
                    children.appendChild(buildFileItem(child));
                }
            }
            details.appendChild(children);
        }

        item.appendChild(details);
        return item;
    }

    function buildFileItem(file) {
        const item = document.createElement('li');
        item.className = 'tree-item';
        const meta = FILE_META[file.fileType] || FILE_META.other;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'tree-row tree-file';
        button.dataset.path = file.path;
        button.dataset.fileType = file.fileType;
        button.title = file.path;
        button.innerHTML = `${iconSvg(meta.icon, 'tree-file-icon')}<span class="tree-name"></span>`;
        button.querySelector('.tree-name').textContent = file.name;
        if (state.selectedFile && state.selectedFile.path === file.path) {
            button.classList.add('is-active');
            button.setAttribute('aria-current', 'true');
        }
        item.appendChild(button);
        return item;
    }

    function filterFiles(query) {
        const terms = query.toLocaleLowerCase('zh-CN').trim().split(/\s+/).filter(Boolean);
        if (!terms.length) return [];
        const firstTerm = terms[0];
        return state.flatFiles
            .filter((file) => terms.every((term) => file.pathLower.includes(term)))
            .map((file) => {
                let rank = 3;
                if (file.nameLower.startsWith(firstTerm)) rank = 0;
                else if (file.nameLower.includes(firstTerm)) rank = 1;
                else if (file.pathLower.includes(firstTerm)) rank = 2;
                return { file, rank };
            })
            .sort((a, b) => a.rank - b.rank || a.file.path.localeCompare(b.file.path, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }))
            .map((entry) => entry.file);
    }

    function renderSearchResults(query) {
        const tree = els.fileTree;
        tree.replaceChildren();
        const matches = filterFiles(query);
        els.treeSummary.textContent = matches.length
            ? `找到 ${formatCount(matches.length)} 个文件`
            : '没有找到匹配的文件';

        if (!matches.length) {
            const item = document.createElement('li');
            item.className = 'sidebar-state';
            item.innerHTML = `
                <span class="sidebar-state__icon" aria-hidden="true">${iconSvg('search')}</span>
                <strong>没有找到匹配的文件</strong>
                <p>试试更短的关键词，或清除搜索查看全部目录。</p>
                <button class="button button--secondary" type="button" data-action="clear-search">清除搜索</button>
            `;
            item.querySelector('[data-action="clear-search"]').addEventListener('click', () => {
                clearSearch();
                els.fileSearch.focus();
            });
            tree.appendChild(item);
            return;
        }

        const fragment = document.createDocumentFragment();
        for (const file of matches) {
            const meta = FILE_META[file.fileType] || FILE_META.other;
            const item = document.createElement('li');
            item.className = 'tree-item';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'search-result';
            button.dataset.path = file.path;
            button.dataset.fileType = file.fileType;
            button.title = file.path;
            button.innerHTML = `
                ${iconSvg(meta.icon, 'search-result-icon')}
                <span class="search-result-copy">
                    <span class="search-result-name"></span>
                    <span class="search-result-path"></span>
                </span>
            `;
            button.querySelector('.search-result-name').textContent = file.name;
            button.querySelector('.search-result-path').textContent = getParentPath(file.path) || '根目录';
            if (state.selectedFile && state.selectedFile.path === file.path) {
                button.classList.add('is-active');
                button.setAttribute('aria-current', 'true');
            }
            item.appendChild(button);
            fragment.appendChild(item);
        }
        tree.appendChild(fragment);
    }

    function updateSearchControls() {
        const hasQuery = els.fileSearch.value.length > 0;
        els.clearSearch.hidden = !hasQuery;
        els.searchKbd.hidden = hasQuery;
    }

    function clearSearch() {
        state.query = '';
        els.fileSearch.value = '';
        updateSearchControls();
        renderTreeArea();
    }

    function updateActiveTreeItems() {
        const selectedPath = state.selectedFile ? state.selectedFile.path : '';
        els.fileTree.querySelectorAll('.tree-file, .search-result').forEach((element) => {
            const active = Boolean(selectedPath) && element.dataset.path === selectedPath;
            element.classList.toggle('is-active', active);
            if (active) element.setAttribute('aria-current', 'true');
            else element.removeAttribute('aria-current');
        });
    }

    function findTreeSummary(path) {
        return Array.from(els.fileTree.querySelectorAll('details.folder')).find((details) => details.dataset.path === path)?.querySelector(':scope > summary') || null;
    }

    function findTreeFileButton(path) {
        return Array.from(els.fileTree.querySelectorAll('.tree-file')).find((button) => button.dataset.path === path) || null;
    }

    function expandAncestors(filePath) {
        const parts = filePath.split('/').filter(Boolean);
        for (let index = 1; index < parts.length; index += 1) {
            state.expandedPaths.add(parts.slice(0, index).join('/'));
        }
    }

    function expandFolderPath(folderPath) {
        const parts = folderPath.split('/').filter(Boolean);
        for (let index = 1; index <= parts.length; index += 1) {
            state.expandedPaths.add(parts.slice(0, index).join('/'));
        }
    }

    function openFileFromSidebar(path) {
        if (!state.library) return;
        const file = state.library.filesByPath.get(path);
        if (!file) return;

        const hadQuery = Boolean(state.query.trim());
        if (hadQuery) {
            state.query = '';
            els.fileSearch.value = '';
            updateSearchControls();
        }
        expandAncestors(file.path);
        if (hadQuery) renderTreeArea();

        selectFile(file);

        if (compactQuery.matches) {
            closeSidebar(false);
            els.fileName.focus({ preventScroll: true });
        } else if (hadQuery) {
            const button = findTreeFileButton(file.path);
            if (button) {
                button.focus({ preventScroll: true });
                button.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
            }
        }
    }

    function openCategory(folderPath, opener) {
        if (!state.library) return;
        expandFolderPath(folderPath);
        if (state.query) {
            state.query = '';
            els.fileSearch.value = '';
            updateSearchControls();
        }
        renderTreeArea();
        const summary = findTreeSummary(folderPath);
        if (compactQuery.matches) {
            openSidebar(opener || document.activeElement, summary || null);
            if (summary) {
                window.setTimeout(() => {
                    if (state.sidebarOpen) summary.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
                }, 80);
            }
        } else {
            if (summary) summary.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
            const name = folderPath.split('/').pop() || folderPath;
            announce(`已在文件目录中展开 ${name}`);
        }
    }

    function revealFolderInSidebar(folderPath, opener) {
        if (!state.library) return;
        expandFolderPath(folderPath);
        if (state.query) {
            state.query = '';
            els.fileSearch.value = '';
            updateSearchControls();
        }
        renderTreeArea();
        const summary = findTreeSummary(folderPath);
        if (compactQuery.matches) {
            openSidebar(opener || document.activeElement, summary || null);
            if (summary) {
                window.setTimeout(() => {
                    if (state.sidebarOpen) summary.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
                }, 80);
            }
        } else if (summary) {
            summary.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
        }
    }

    /* ---------- Sidebar sheet / accessibility ---------- */

    function syncSidebarState() {
        const compact = compactQuery.matches;
        if (compact) {
            els.sidebar.setAttribute('role', 'dialog');
            if (state.sidebarOpen) {
                els.sidebar.removeAttribute('inert');
                els.sidebar.removeAttribute('aria-hidden');
                els.sidebar.setAttribute('aria-modal', 'true');
                document.body.classList.add('sidebar-open');
                els.directoryButton.setAttribute('aria-expanded', 'true');
            } else {
                els.sidebar.setAttribute('inert', '');
                els.sidebar.setAttribute('aria-hidden', 'true');
                els.sidebar.removeAttribute('aria-modal');
                document.body.classList.remove('sidebar-open');
                els.directoryButton.setAttribute('aria-expanded', 'false');
            }
        } else {
            state.sidebarOpen = false;
            state.sidebarOpener = null;
            els.sidebar.removeAttribute('role');
            els.sidebar.removeAttribute('inert');
            els.sidebar.removeAttribute('aria-hidden');
            els.sidebar.removeAttribute('aria-modal');
            document.body.classList.remove('sidebar-open');
            els.directoryButton.setAttribute('aria-expanded', 'false');
        }
    }

    function openSidebar(opener, initialFocus = null) {
        if (!compactQuery.matches) return;
        state.sidebarOpener = opener || document.activeElement;
        state.sidebarOpen = true;
        syncSidebarState();
        const target = initialFocus || els.sidebarClose;
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
                if (state.sidebarOpen && target && target.getClientRects().length) {
                    target.focus({ preventScroll: true });
                    if (!initialFocus) {
                        const active = els.fileTree.querySelector('.is-active');
                        if (active && active.getClientRects().length && !active.closest('details:not([open])')) {
                            active.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
                        }
                    }
                }
            });
        });
    }

    function closeSidebar(restoreFocus = true) {
        if (!state.sidebarOpen) return;
        const opener = state.sidebarOpener;
        state.sidebarOpen = false;
        state.sidebarOpener = null;
        syncSidebarState();
        if (restoreFocus) {
            const target = opener && document.contains(opener) && opener.getClientRects().length
                ? opener
                : els.directoryButton;
            if (target && target.getClientRects().length) target.focus({ preventScroll: true });
        }
    }

    function getSidebarFocusableElements() {
        const selector = 'a[href], button:not([disabled]), input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
        return Array.from(els.sidebar.querySelectorAll(selector)).filter((element) => {
            if (element.closest('[hidden]')) return false;
            let ancestor = element.parentElement;
            while (ancestor && ancestor !== els.sidebar) {
                if (ancestor.tagName === 'DETAILS' && !ancestor.open) {
                    const summary = ancestor.querySelector(':scope > summary');
                    if (!(summary && summary.contains(element))) return false;
                }
                ancestor = ancestor.parentElement;
            }
            return element.getClientRects().length > 0 &&
                window.getComputedStyle(element).visibility !== 'hidden';
        });
    }

    function handleGlobalKeydown(event) {
        if (compactQuery.matches && state.sidebarOpen) {
            if (event.key === 'Escape') {
                if (document.activeElement === els.fileSearch && els.fileSearch.value) {
                    event.preventDefault();
                    clearSearch();
                    return;
                }
                event.preventDefault();
                closeSidebar(true);
                return;
            }
            if (event.key === 'Tab') {
                const focusable = getSidebarFocusableElements();
                if (!focusable.length) {
                    event.preventDefault();
                    return;
                }
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (event.shiftKey && (document.activeElement === first || !els.sidebar.contains(document.activeElement))) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && (document.activeElement === last || !els.sidebar.contains(document.activeElement))) {
                    event.preventDefault();
                    first.focus();
                }
                return;
            }
        }

        if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isEditableElement(event.target)) {
            event.preventDefault();
            if (compactQuery.matches) {
                if (state.sidebarOpen) {
                    els.fileSearch.focus();
                    els.fileSearch.select();
                } else {
                    openSidebar(document.activeElement, els.fileSearch);
                }
            } else {
                els.fileSearch.focus();
                els.fileSearch.select();
            }
        }
    }

    /* ---------- Data loading ---------- */

    function applyLibrary(entries, fetchedAt, truncated) {
        const library = buildLibrary(entries);
        state.library = library;
        state.rootFolders = library.root.children;
        state.flatFiles = library.files;
        state.filesByPath = library.filesByPath;
        state.refreshedAt = fetchedAt;
        state.loading = false;
        state.error = null;
        state.truncated = Boolean(truncated);

        const selectedPath = state.selectedFile ? state.selectedFile.path : null;
        if (selectedPath) {
            const updated = library.filesByPath.get(selectedPath);
            if (updated) {
                state.selectedFile = updated;
                renderPreviewHeader(updated);
            } else {
                state.selectedFile = null;
                cancelPreview();
                els.previewHeader.hidden = true;
                els.fileView.hidden = true;
                els.homeView.hidden = false;
                els.previewContent.scrollTop = 0;
                document.title = 'LEAPTING 资料库';
                showToast('当前预览的文件已不在目录中');
            }
        }

        renderDashboard();
    }

    async function loadLibrary({ force = false } = {}) {
        if (state.requestPending) return;

        if (!force && !state.library) {
            const cached = readCache();
            if (cached) {
                applyLibrary(cached.entries, cached.fetchedAt, Boolean(cached.truncated));
                return;
            }
        }

        state.requestPending = true;
        if (!state.library) {
            state.loading = true;
            state.error = null;
            renderDashboard();
        }
        updateRequestUI();

        try {
            const result = await fetchLibraryTree();
            writeCache(result.entries, result.fetchedAt);
            applyLibrary(result.entries, result.fetchedAt, result.truncated);
            if (force) showToast('资料目录已更新');
        } catch (error) {
            console.error('加载资料目录失败：', error);
            if (state.library) {
                showToast('刷新失败，仍显示上次目录');
            } else {
                state.loading = false;
                state.error = error;
                renderDashboard();
            }
        } finally {
            state.requestPending = false;
            updateRequestUI();
        }
    }

    /* ---------- Preview lifecycle ---------- */

    function disposePdf() {
        const context = state.pdfContext;
        if (context) {
            if (context.observer) {
                try { context.observer.disconnect(); } catch (error) { /* noop */ }
            }
            if (context.resizeTimer) window.clearTimeout(context.resizeTimer);
            if (context.activeRenderTask) {
                try { context.activeRenderTask.cancel(); } catch (error) { /* noop */ }
            }
        }
        state.pdfContext = null;
        state.currentPdf = null;
        const task = state.pdfLoadingTask;
        state.pdfLoadingTask = null;
        if (task) {
            try {
                const result = task.destroy();
                if (result && typeof result.catch === 'function') result.catch(() => {});
            } catch (error) {
                // A cancelled loading task is expected when switching files.
            }
        }
    }

    function cancelPreview() {
        state.renderToken += 1;
        if (state.previewAbort) {
            try { state.previewAbort.abort(); } catch (error) { /* noop */ }
            state.previewAbort = null;
        }
        disposePdf();
        els.fileView.replaceChildren();
        els.fileView.setAttribute('aria-busy', 'false');
    }

    function renderPreviewHeader(file) {
        const meta = FILE_META[file.fileType] || FILE_META.other;
        els.fileName.textContent = file.name;
        els.previewBadge.dataset.fileType = file.fileType;
        els.previewBadgeIcon.setAttribute('href', `#i-${meta.icon}`);
        els.fileMeta.textContent = `${meta.label} · ${formatBytes(file.size)} · ${getParentPath(file.path)}`;
        els.downloadButton.href = fileUrl(file.path);
        els.downloadButton.setAttribute('download', file.name);
        els.downloadButton.setAttribute('aria-label', `下载 ${file.name}`);
    }

    function selectFile(file, { announceChange = true } = {}) {
        if (!file) return;
        state.selectedFile = file;
        cancelPreview();
        const token = state.renderToken;

        els.homeView.hidden = true;
        els.fileView.hidden = false;
        els.previewHeader.hidden = false;
        els.fileView.dataset.fileType = file.fileType;
        els.previewContent.scrollTop = 0;

        renderPreviewHeader(file);
        renderBreadcrumb();
        updateActiveTreeItems();
        document.title = `${file.name} · LEAPTING 资料库`;
        renderFilePreview(file, token);
        if (announceChange) announce(`正在预览 ${file.name}`);
    }

    function goHome({ announceChange = false } = {}) {
        state.selectedFile = null;
        cancelPreview();
        els.previewHeader.hidden = true;
        els.fileView.hidden = true;
        els.homeView.hidden = false;
        els.previewContent.scrollTop = 0;
        document.title = 'LEAPTING 资料库';
        renderBreadcrumb();
        updateActiveTreeItems();
        if (announceChange) announce('已返回资料库首页');
    }

    function retrySelectedPreview() {
        if (state.selectedFile) selectFile(state.selectedFile, { announceChange: false });
    }

    function renderFilePreview(file, token) {
        els.fileView.setAttribute('aria-busy', 'false');
        switch (file.fileType) {
            case 'image':
                previewImage(file, token);
                break;
            case 'video':
                previewVideo(file, token);
                break;
            case 'pdf':
                previewPDF(file, token);
                break;
            case 'markdown':
                previewMarkdown(file, token);
                break;
            case 'text':
                previewText(file, token);
                break;
            case 'excel':
            case 'word':
                previewUnsupported(file, token);
                break;
            default:
                previewUnsupported(file, token);
        }
    }

    function createDownloadLink(file, className = 'button button--primary') {
        const link = document.createElement('a');
        link.className = className;
        link.href = fileUrl(file.path);
        link.download = file.name;
        link.innerHTML = `${iconSvg('download')}<span>下载文件</span>`;
        return link;
    }

    function renderPreviewLoader(label) {
        els.fileView.setAttribute('aria-busy', 'true');
        const wrapper = document.createElement('div');
        wrapper.className = 'preview-loader';
        wrapper.setAttribute('role', 'status');
        wrapper.innerHTML = '<span class="spinner" aria-hidden="true"></span><span></span>';
        wrapper.querySelector('span:last-child').textContent = label;
        els.fileView.replaceChildren(wrapper);
    }

    function renderPreviewMessage({ iconName, title, message, fileType, variant = 'info', retry = false, download = false }) {
        els.fileView.setAttribute('aria-busy', 'false');
        const wrapper = document.createElement('div');
        wrapper.className = 'preview-state';
        if (variant === 'error') wrapper.setAttribute('role', 'alert');
        const badge = document.createElement('span');
        badge.className = 'preview-state__icon';
        badge.dataset.fileType = fileType || 'other';
        badge.setAttribute('aria-hidden', 'true');
        badge.innerHTML = iconSvg(iconName || 'file');
        const heading = document.createElement('h3');
        heading.textContent = title;
        const paragraph = document.createElement('p');
        paragraph.textContent = message;
        wrapper.append(badge, heading, paragraph);
        const file = state.selectedFile;
        if ((retry && file) || (download && file)) {
            const actions = document.createElement('div');
            actions.className = 'preview-state__actions';
            if (retry && file) {
                const retryButton = document.createElement('button');
                retryButton.type = 'button';
                retryButton.className = 'button button--secondary';
                retryButton.innerHTML = `${iconSvg('refresh')}<span>重试</span>`;
                retryButton.addEventListener('click', retrySelectedPreview);
                actions.appendChild(retryButton);
            }
            if (download && file) actions.appendChild(createDownloadLink(file));
            wrapper.appendChild(actions);
        }
        els.fileView.replaceChildren(wrapper);
    }

    function showPreviewError(title, message, token) {
        if (token !== state.renderToken) return;
        renderPreviewMessage({
            iconName: 'alert-triangle',
            title,
            message,
            fileType: state.selectedFile ? state.selectedFile.fileType : 'other',
            variant: 'error',
            retry: true,
            download: true
        });
    }

    function previewUnsupported(file) {
        const meta = FILE_META[file.fileType] || FILE_META.other;
        const office = file.fileType === 'excel' || file.fileType === 'word';
        renderPreviewMessage({
            iconName: meta.icon,
            title: office ? '此办公文件暂不支持在线预览' : '此文件暂不支持在线预览',
            message: '下载后可使用本地应用打开查看，原始文件不会受到任何修改。',
            fileType: file.fileType,
            variant: 'info',
            download: true
        });
    }

    function previewImage(file, token) {
        els.fileView.setAttribute('aria-busy', 'true');
        const stage = document.createElement('div');
        stage.className = 'image-stage';
        const image = document.createElement('img');
        image.className = 'image-preview';
        image.alt = file.name;
        image.decoding = 'async';
        const overlay = document.createElement('div');
        overlay.className = 'image-loader-overlay';
        overlay.innerHTML = '<span class="spinner spinner--small" aria-hidden="true"></span><span>正在加载图片…</span>';
        stage.append(image, overlay);
        els.fileView.replaceChildren(stage);

        image.addEventListener('load', () => {
            if (token !== state.renderToken) return;
            overlay.hidden = true;
            els.fileView.setAttribute('aria-busy', 'false');
        }, { once: true });
        image.addEventListener('error', () => {
            if (token !== state.renderToken) return;
            showPreviewError('图片无法加载', '文件可能暂时无法访问，请重试或直接下载。', token);
        }, { once: true });
        image.src = fileUrl(file.path);
    }

    function previewVideo(file, token) {
        els.fileView.setAttribute('aria-busy', 'false');
        const stage = document.createElement('div');
        stage.className = 'video-stage';
        const video = document.createElement('video');
        video.className = 'video-preview';
        video.controls = true;
        video.preload = 'metadata';
        video.playsInline = true;
        video.setAttribute('aria-label', `${file.name} 视频预览`);
        video.addEventListener('error', () => {
            if (token !== state.renderToken) return;
            showPreviewError('视频无法加载', '视频可能暂时无法访问，请重试或直接下载。', token);
        }, { once: true });
        video.src = fileUrl(file.path);
        stage.appendChild(video);
        els.fileView.replaceChildren(stage);
    }

    async function previewText(file, token) {
        renderPreviewLoader('正在读取文本…');
        const controller = new AbortController();
        state.previewAbort = controller;
        try {
            const response = await fetch(fileUrl(file.path), { signal: controller.signal, cache: 'no-store' });
            if (token !== state.renderToken) return;
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const text = await response.text();
            if (token !== state.renderToken) return;
            const shell = document.createElement('div');
            shell.className = 'document-shell';
            const pre = document.createElement('pre');
            pre.className = 'text-preview';
            pre.tabIndex = 0;
            pre.textContent = text.length ? text : '（空文件）';
            shell.appendChild(pre);
            els.fileView.replaceChildren(shell);
            els.fileView.setAttribute('aria-busy', 'false');
        } catch (error) {
            if (token !== state.renderToken || (error && error.name === 'AbortError')) return;
            console.error('文本加载失败：', error);
            showPreviewError('无法加载文本', '文件可能暂时无法访问，请重试或直接下载。', token);
        } finally {
            if (state.previewAbort === controller) state.previewAbort = null;
        }
    }

    function resolveDocumentUrl(url, filePath) {
        try {
            const base = new URL(fileUrl(filePath), window.location.href);
            return new URL(url, base).href;
        } catch (error) {
            return url;
        }
    }

    function sanitizeMarkdown(html, filePath) {
        const template = document.createElement('template');
        template.innerHTML = html;
        template.content.querySelectorAll('script, style, iframe, object, embed, link, meta, base, form').forEach((node) => node.remove());

        for (const element of template.content.querySelectorAll('*')) {
            for (const attribute of Array.from(element.attributes)) {
                const name = attribute.name.toLowerCase();
                if (name.startsWith('on') || name === 'style' || name === 'srcdoc') {
                    element.removeAttribute(attribute.name);
                    continue;
                }
                if (name === 'href' || name === 'src' || name === 'xlink:href') {
                    const value = attribute.value.trim();
                    if (/^(?:javascript|vbscript|data:text\/html)/i.test(value)) {
                        element.removeAttribute(attribute.name);
                    }
                }
            }

            if (element.tagName === 'A') {
                const href = element.getAttribute('href');
                if (href) {
                    if (!/^(?:#|(?:https?:|mailto:|tel:))/i.test(href)) {
                        element.setAttribute('href', resolveDocumentUrl(href, filePath));
                    }
                    if (!href.startsWith('#')) {
                        element.setAttribute('target', '_blank');
                        element.setAttribute('rel', 'noopener noreferrer');
                    }
                }
            } else if (element.tagName === 'IMG') {
                const src = element.getAttribute('src');
                if (src && !/^(?:https?:|data:image\/)/i.test(src)) {
                    element.setAttribute('src', resolveDocumentUrl(src, filePath));
                }
                element.setAttribute('loading', 'lazy');
                if (!element.hasAttribute('alt')) element.setAttribute('alt', '');
            }
        }

        const tables = Array.from(template.content.querySelectorAll('table'));
        tables.forEach((table, index) => {
            const wrapper = document.createElement('div');
            wrapper.className = 'markdown-table-wrap';
            wrapper.tabIndex = 0;
            wrapper.setAttribute('role', 'region');
            wrapper.setAttribute('aria-label', `数据表格 ${index + 1}，可横向滚动查看`);
            table.parentNode.insertBefore(wrapper, table);
            wrapper.appendChild(table);
        });

        return template.content;
    }

    function renderMarkdownFallback(text) {
        const shell = document.createElement('div');
        shell.className = 'document-shell';
        const note = document.createElement('p');
        note.className = 'markdown-fallback-note';
        note.textContent = 'Markdown 排版组件暂未加载，以下显示原始文本内容。';
        const pre = document.createElement('pre');
        pre.className = 'text-preview';
        pre.tabIndex = 0;
        pre.textContent = text.length ? text : '（空文档）';
        shell.append(note, pre);
        return shell;
    }

    async function previewMarkdown(file, token) {
        renderPreviewLoader('正在读取 Markdown…');
        const controller = new AbortController();
        state.previewAbort = controller;
        try {
            const response = await fetch(fileUrl(file.path), { signal: controller.signal, cache: 'no-store' });
            if (token !== state.renderToken) return;
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const text = await response.text();
            if (token !== state.renderToken) return;

            let rendered = false;
            if (window.marked && typeof window.marked.parse === 'function') {
                try {
                    const html = window.marked.parse(text, { gfm: true, breaks: false });
                    if (typeof html === 'string') {
                        const article = document.createElement('article');
                        article.className = 'markdown-body';
                        article.appendChild(sanitizeMarkdown(html, file.path));
                        els.fileView.replaceChildren(article);
                        rendered = true;
                    }
                } catch (error) {
                    console.error('Markdown 解析失败：', error);
                }
            }
            if (!rendered) els.fileView.replaceChildren(renderMarkdownFallback(text));
            els.fileView.setAttribute('aria-busy', 'false');
        } catch (error) {
            if (token !== state.renderToken || (error && error.name === 'AbortError')) return;
            console.error('Markdown 加载失败：', error);
            showPreviewError('无法加载 Markdown 文档', '文件可能暂时无法访问，请重试或直接下载。', token);
        } finally {
            if (state.previewAbort === controller) state.previewAbort = null;
        }
    }

    async function previewPDF(file, token) {
        if (!window.pdfjsLib || typeof window.pdfjsLib.getDocument !== 'function') {
            showPreviewError('PDF 预览组件暂不可用', '请检查网络后重试，或直接下载文件查看。', token);
            return;
        }

        try {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
        } catch (error) {
            // getDocument will report a useful error if the library is incomplete.
        }

        renderPreviewLoader('正在加载 PDF…');
        let loadingTask;
        try {
            loadingTask = window.pdfjsLib.getDocument({ url: fileUrl(file.path), withCredentials: false });
            state.pdfLoadingTask = loadingTask;
        } catch (error) {
            if (token === state.renderToken) {
                console.error('PDF 初始化失败：', error);
                showPreviewError('无法打开 PDF', 'PDF 文件可能暂时无法访问，请重试或直接下载。', token);
            }
            return;
        }

        try {
            const pdf = await loadingTask.promise;
            if (token !== state.renderToken) {
                try { pdf.destroy(); } catch (error) { /* noop */ }
                return;
            }
            state.currentPdf = pdf;
            buildPdfViewer(file, pdf, token);
        } catch (error) {
            if (token !== state.renderToken) return;
            console.error('PDF 加载失败：', error);
            const message = error && error.name === 'PasswordException'
                ? '该 PDF 已加密，无法在线预览，请下载后查看。'
                : 'PDF 文件可能较大或网络暂时不可用，请重试或直接下载。';
            showPreviewError('无法加载 PDF', message, token);
        }
    }

    function buildPdfViewer(file, pdf, token) {
        const viewer = document.createElement('div');
        viewer.className = 'pdf-viewer';
        const toolbar = document.createElement('div');
        toolbar.className = 'pdf-toolbar';
        toolbar.innerHTML = `
            <span class="pdf-toolbar__count">${iconSvg('file-text')}<span>共 <span class="pdf-toolbar__num"></span> 页</span></span>
            <span class="pdf-toolbar__fit">已适配当前屏幕宽度</span>
        `;
        toolbar.querySelector('.pdf-toolbar__num').textContent = formatCount(pdf.numPages);
        const pagesHost = document.createElement('div');
        pagesHost.className = 'pdf-pages';
        viewer.append(toolbar, pagesHost);
        els.fileView.replaceChildren(viewer);

        const context = {
            pdf,
            pagesHost,
            renderPass: 0,
            lastWidth: 0,
            activeRenderTask: null,
            resizeTimer: 0,
            observer: null
        };
        state.pdfContext = context;

        if (typeof ResizeObserver === 'function') {
            const observer = new ResizeObserver(() => {
                if (state.pdfContext !== context) return;
                const width = Math.floor(pagesHost.clientWidth);
                if (width > 0 && Math.abs(width - context.lastWidth) > 24) {
                    window.clearTimeout(context.resizeTimer);
                    context.resizeTimer = window.setTimeout(() => {
                        const currentWidth = Math.floor(pagesHost.clientWidth);
                        if (state.pdfContext === context && token === state.renderToken && Math.abs(currentWidth - context.lastWidth) > 24) {
                            renderPdfPages(context, token);
                        }
                    }, 220);
                }
            });
            context.observer = observer;
            observer.observe(pagesHost);
        }

        renderPdfPages(context, token);
    }

    async function renderPdfPages(context, token) {
        const pass = ++context.renderPass;
        if (context.activeRenderTask) {
            try { context.activeRenderTask.cancel(); } catch (error) { /* noop */ }
            context.activeRenderTask = null;
        }
        context.pagesHost.replaceChildren();

        let width = Math.floor(context.pagesHost.clientWidth);
        if (width < 120) {
            await new Promise((resolve) => window.requestAnimationFrame(resolve));
            if (pass !== context.renderPass || token !== state.renderToken) return;
            width = Math.floor(context.pagesHost.clientWidth);
        }
        if (width < 120) width = 720;
        context.lastWidth = width;

        const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
        els.fileView.setAttribute('aria-busy', 'true');

        try {
            for (let pageNumber = 1; pageNumber <= context.pdf.numPages; pageNumber += 1) {
                if (pass !== context.renderPass || token !== state.renderToken) return;
                const page = await context.pdf.getPage(pageNumber);
                if (pass !== context.renderPass || token !== state.renderToken) return;

                const baseViewport = page.getViewport({ scale: 1 });
                const renderViewport = page.getViewport({ scale: (width / baseViewport.width) * dpr });
                const canvas = document.createElement('canvas');
                canvas.className = 'pdf-canvas';
                canvas.width = Math.max(1, Math.floor(renderViewport.width));
                canvas.height = Math.max(1, Math.floor(renderViewport.height));
                canvas.setAttribute('role', 'img');
                canvas.setAttribute('aria-label', `${state.selectedFile ? state.selectedFile.name : 'PDF'}，第 ${pageNumber} 页，共 ${context.pdf.numPages} 页`);

                const pageWrapper = document.createElement('div');
                pageWrapper.className = 'pdf-page';
                pageWrapper.appendChild(canvas);
                context.pagesHost.appendChild(pageWrapper);

                const task = page.render({
                    canvasContext: canvas.getContext('2d', { alpha: false }),
                    viewport: renderViewport
                });
                context.activeRenderTask = task;
                try {
                    await task.promise;
                } catch (error) {
                    if (pass !== context.renderPass || token !== state.renderToken) return;
                    throw error;
                }
                if (context.activeRenderTask === task) context.activeRenderTask = null;
            }

            if (pass === context.renderPass && token === state.renderToken) {
                els.fileView.setAttribute('aria-busy', 'false');
            }
        } catch (error) {
            if (pass !== context.renderPass || token !== state.renderToken) return;
            console.error('PDF 渲染失败：', error);
            if (state.pdfContext === context) {
                if (context.observer) {
                    try { context.observer.disconnect(); } catch (observerError) { /* noop */ }
                }
                state.pdfContext = null;
            }
            showPreviewError('PDF 渲染失败', '此文件未能正常显示，请重试或直接下载。', token);
        }
    }

    /* ---------- Breadcrumbs ---------- */

    function renderBreadcrumb() {
        const list = els.breadcrumbList;
        list.replaceChildren();

        function appendSeparator() {
            const item = document.createElement('li');
            item.className = 'breadcrumb-item';
            item.setAttribute('aria-hidden', 'true');
            item.innerHTML = iconSvg('chevron-right', 'breadcrumb-sep');
            list.appendChild(item);
        }

        function appendButton(label, title, onClick, current = false) {
            const item = document.createElement('li');
            item.className = 'breadcrumb-item';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'breadcrumb-btn';
            button.textContent = label;
            button.title = title;
            if (current) button.setAttribute('aria-current', 'location');
            button.addEventListener('click', onClick);
            item.appendChild(button);
            list.appendChild(item);
        }

        if (!state.selectedFile) {
            const item = document.createElement('li');
            item.className = 'breadcrumb-item';
            item.setAttribute('aria-current', 'page');
            const current = document.createElement('span');
            current.className = 'breadcrumb-current';
            current.textContent = '资料库';
            item.appendChild(current);
            list.appendChild(item);
        } else {
            appendButton('资料库', '返回资料库首页', () => goHome({ announceChange: true }));
            const parts = state.selectedFile.path.split('/').slice(0, -1);
            let accumulated = '';
            parts.forEach((part, index) => {
                accumulated += (index ? '/' : '') + part;
                const folderPath = accumulated;
                appendSeparator();
                appendButton(part, `在文件目录中查看 ${folderPath}`, (event) => {
                    revealFolderInSidebar(folderPath, event.currentTarget);
                }, index === parts.length - 1);
            });
        }

        window.requestAnimationFrame(() => {
            list.scrollLeft = list.scrollWidth;
        });
    }

    /* ---------- Theme ---------- */

    function getStoredTheme() {
        try {
            const stored = window.localStorage.getItem(THEME_KEY);
            return stored === 'dark' || stored === 'light' ? stored : null;
        } catch (error) {
            return null;
        }
    }

    function applyTheme(theme, { persist = false } = {}) {
        const value = theme === 'dark' ? 'dark' : 'light';
        const root = document.documentElement;
        if (root.dataset.theme !== value) {
            root.classList.add('theme-switching');
            window.requestAnimationFrame(() => {
                window.requestAnimationFrame(() => root.classList.remove('theme-switching'));
            });
        }
        root.dataset.theme = value;
        if (persist) {
            try { window.localStorage.setItem(THEME_KEY, value); } catch (error) { /* noop */ }
        }
        if (els.themeColorMeta) els.themeColorMeta.setAttribute('content', value === 'dark' ? '#07111f' : '#edf4fa');
        const dark = value === 'dark';
        els.themeToggle.setAttribute('aria-label', dark ? '切换到浅色主题' : '切换到深色主题');
        els.themeToggle.title = dark ? '切换到浅色主题' : '切换到深色主题';
    }

    function initTheme() {
        applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
        els.themeToggle.addEventListener('click', () => {
            const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
            applyTheme(next, { persist: true });
            announce(next === 'dark' ? '已切换到深色主题' : '已切换到浅色主题');
        });
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const onSystemThemeChange = (event) => {
            if (!getStoredTheme()) applyTheme(event.matches ? 'dark' : 'light');
        };
        if (typeof media.addEventListener === 'function') media.addEventListener('change', onSystemThemeChange);
        else if (typeof media.addListener === 'function') media.addListener(onSystemThemeChange);
        window.addEventListener('storage', (event) => {
            if (event.key !== THEME_KEY) return;
            const stored = getStoredTheme();
            applyTheme(stored || (media.matches ? 'dark' : 'light'));
        });
    }

    /* ---------- Event wiring & startup ---------- */

    function bindEvents() {
        els.refreshButton.addEventListener('click', () => loadLibrary({ force: true }));

        els.fileSearch.addEventListener('input', () => {
            state.query = els.fileSearch.value;
            updateSearchControls();
            renderTreeArea();
        });
        els.fileSearch.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && els.fileSearch.value) {
                event.preventDefault();
                event.stopPropagation();
                clearSearch();
            }
        });
        els.clearSearch.addEventListener('click', () => {
            clearSearch();
            els.fileSearch.focus();
        });

        els.fileTree.addEventListener('click', (event) => {
            const button = event.target.closest('button');
            if (!button || !els.fileTree.contains(button)) return;
            if (button.classList.contains('tree-file') || button.classList.contains('search-result')) {
                openFileFromSidebar(button.dataset.path);
            }
        });
        els.fileTree.addEventListener('toggle', (event) => {
            const target = event.target;
            if (!(target instanceof Element) || !target.matches('details.folder')) return;
            if (target.open) state.expandedPaths.add(target.dataset.path);
            else state.expandedPaths.delete(target.dataset.path);
        }, true);

        els.directoryButton.addEventListener('click', () => openSidebar(els.directoryButton, els.sidebarClose));
        els.sidebarClose.addEventListener('click', () => closeSidebar(true));
        els.sidebarBackdrop.addEventListener('click', () => closeSidebar(true));
        document.addEventListener('keydown', handleGlobalKeydown);

        compactQuery.addEventListener('change', () => {
            const focusWasInSidebar = els.sidebar.contains(document.activeElement);
            syncSidebarState();
            if (compactQuery.matches && !state.sidebarOpen && focusWasInSidebar) {
                els.directoryButton.focus({ preventScroll: true });
            }
        });

        const brand = document.querySelector('.brand');
        if (brand) {
            brand.addEventListener('click', (event) => {
                event.preventDefault();
                goHome({ announceChange: true });
            });
        }
    }

    function init() {
        initTheme();
        bindEvents();
        updateSearchControls();
        syncSidebarState();
        renderDashboard();
        updateRequestUI();
        loadLibrary();
    }

    init();
})();
