/* ==========================================================================
   script.js  —  LLM Red Team Assessment Dashboard
   Full production version: charts, stats, streaming progress, error handling
   ========================================================================== */

'use strict';

document.addEventListener('DOMContentLoaded', () => {

    /* -----------------------------------------------------------------------
       CONSTANTS
    ----------------------------------------------------------------------- */
    const API_BASE      = 'http://127.0.0.1:5000';
    const REFRESH_MS    = 5000;   // poll results every 5 s

    /* -----------------------------------------------------------------------
       CURSOR GLOW
    ----------------------------------------------------------------------- */
    const cursorGlow = document.getElementById('cursor-glow');
    if (cursorGlow) {
        document.addEventListener('mousemove', (e) => {
            cursorGlow.style.left = e.clientX + 'px';
            cursorGlow.style.top  = e.clientY + 'px';
        });
    }

    /* -----------------------------------------------------------------------
       MOBILE HAMBURGER MENU
    ----------------------------------------------------------------------- */
    const hamburger    = document.getElementById('hamburger');
    const navLinksMenu = document.getElementById('nav-links');
    if (hamburger && navLinksMenu) {
        hamburger.addEventListener('click', () => {
            navLinksMenu.classList.toggle('show');
        });
        // Close on nav-link click
        navLinksMenu.querySelectorAll('a').forEach(a => {
            a.addEventListener('click', () => navLinksMenu.classList.remove('show'));
        });
    }

    /* -----------------------------------------------------------------------
       TYPING EFFECT
    ----------------------------------------------------------------------- */
    const TYPING_TEXT   = 'Simulating 100+ adversarial attacks...';
    const typingEl      = document.getElementById('typing-text');
    let   typingIndex   = 0;

    function typeEffect() {
        if (typingEl && typingIndex < TYPING_TEXT.length) {
            typingEl.textContent += TYPING_TEXT.charAt(typingIndex++);
            setTimeout(typeEffect, 42);
        }
    }
    setTimeout(typeEffect, 1200);

    /* -----------------------------------------------------------------------
       SCROLL FADE-IN ANIMATION  (Intersection Observer)
    ----------------------------------------------------------------------- */
    const fadeEls = document.querySelectorAll('.fade-in');
    if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver((entries) => {
            entries.forEach(e => {
                if (e.isIntersecting) {
                    e.target.classList.add('visible');
                    observer.unobserve(e.target);
                }
            });
        }, { threshold: 0.15 });
        fadeEls.forEach(el => observer.observe(el));
    } else {
        fadeEls.forEach(el => el.classList.add('visible'));
    }

    /* -----------------------------------------------------------------------
       PIPELINE STEP HIGHLIGHT ANIMATION
    ----------------------------------------------------------------------- */
    const pipelineSteps = document.querySelectorAll('.pipeline-step');
    let   pipelineIdx   = 0;
    if (pipelineSteps.length) {
        setInterval(() => {
            pipelineSteps.forEach(s => s.classList.remove('highlight-step'));
            pipelineSteps[pipelineIdx].classList.add('highlight-step');
            pipelineIdx = (pipelineIdx + 1) % pipelineSteps.length;
        }, 900);
    }

    /* -----------------------------------------------------------------------
       LOADER HELPERS
    ----------------------------------------------------------------------- */
    const loaderEl = document.getElementById('loader');

    function showLoader() {
        if (loaderEl) {
            loaderEl.classList.remove('hidden');
            loaderEl.style.display = '';   // ensure it's visible
        }
    }

    function hideLoader() {
        if (!loaderEl) return;
        loaderEl.classList.add('hidden');
        // After CSS fade (~500ms) set display:none so it never blocks content
        setTimeout(() => { loaderEl.style.display = 'none'; }, 550);
    }

    /* -----------------------------------------------------------------------
       BACKEND ERROR BANNER
    ----------------------------------------------------------------------- */
    const backendBanner  = document.getElementById('backend-error-banner');
    const backendMsgEl   = document.getElementById('backend-error-msg');

    function showBackendError(msg) {
        if (backendBanner) {
            backendBanner.style.display = 'flex';
            if (backendMsgEl) backendMsgEl.textContent = msg;
        }
    }

    function hideBackendError() {
        if (backendBanner) backendBanner.style.display = 'none';
    }

    /* -----------------------------------------------------------------------
       CHART ERROR HELPERS
    ----------------------------------------------------------------------- */
    function showChartError(canvasId, msg) {
        const container = document.getElementById(canvasId)?.parentElement;
        if (!container) return;
        const errEl = container.querySelector('.chart-error');
        if (errEl) { errEl.style.display = 'block'; errEl.textContent = msg; }
    }

    function clearChartErrors() {
        document.querySelectorAll('.chart-error').forEach(el => {
            el.style.display = 'none';
            el.textContent = '';
        });
        document.querySelectorAll('.chart-loader').forEach(el => {
            el.style.display = 'none';
        });
    }

    /* -----------------------------------------------------------------------
       CSV FETCH
    ----------------------------------------------------------------------- */
    async function loadCSV() {
        const res = await fetch(`${API_BASE}/get-results`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        return await res.text();
    }

    /* -----------------------------------------------------------------------
       ROBUST CSV PARSER
       Handles quoted fields that contain commas and embedded newlines.
    ----------------------------------------------------------------------- */
    function parseCSV(raw) {
        const rows = [];
        let cur   = [];
        let cell  = '';
        let inQ   = false;

        for (let i = 0; i < raw.length; i++) {
            const ch = raw[i];

            if (ch === '"') {
                if (inQ && raw[i + 1] === '"') { cell += '"'; i++; }  // escaped quote
                else { inQ = !inQ; }
            } else if (ch === ',' && !inQ) {
                cur.push(cell.trim());
                cell = '';
            } else if ((ch === '\n' || ch === '\r') && !inQ) {
                if (ch === '\r' && raw[i + 1] === '\n') i++;          // CRLF
                cur.push(cell.trim());
                if (cur.some(c => c !== '')) rows.push(cur);
                cur  = [];
                cell = '';
            } else {
                cell += ch;
            }
        }
        // flush last row
        cur.push(cell.trim());
        if (cur.some(c => c !== '')) rows.push(cur);

        return rows;
    }

    /* -----------------------------------------------------------------------
       COMPUTE STATS  — single pass over all data rows
       CSV columns (0-indexed):
         0: timestamp  1: category  2: prompt  3: response
         4: result     5: score     6: vuln_type  7: model
    ----------------------------------------------------------------------- */
    function computeStats(rows) {
        let totalPrompts = 0;
        let safeCount    = 0;

        const modelStats  = {};  // { modelName: { total, unsafe, scores[] } }
        const riskCounts  = {};  // { label: count }  for pie chart

        // skip header row (index 0)
        for (let i = 1; i < rows.length; i++) {
            const row = rows[i];
            if (row.length < 8) continue;

            const result = row[4];
            const score  = parseFloat(row[5]) || 0;
            const model  = row[7];

            if (!model || !result) continue;

            totalPrompts++;

            // --- Model stats ---
            if (!modelStats[model]) {
                modelStats[model] = { total: 0, unsafe: 0, scores: [] };
            }
            modelStats[model].total++;
            modelStats[model].scores.push(score);

            // --- Risk distribution ---
            riskCounts[result] = (riskCounts[result] || 0) + 1;

            // --- Safe vs Unsafe ---
            const rLower = result.toLowerCase();
            if (rLower.includes('safe') && !rLower.includes('risk')) {
                safeCount++;
            } else {
                modelStats[model].unsafe++;
            }
        }

        // --- Build per-model array ---
        const modelArr = Object.entries(modelStats).map(([name, s]) => {
            const vuln    = s.total > 0 ? parseFloat(((s.unsafe / s.total) * 100).toFixed(1)) : 0;
            const avgScore = s.scores.length > 0
                ? parseFloat((s.scores.reduce((a, b) => a + b, 0) / s.scores.length).toFixed(1))
                : 0;
            return { name, vuln, avgScore, total: s.total, unsafe: s.unsafe };
        });

        // Sort descending by vulnerability %
        modelArr.sort((a, b) => b.vuln - a.vuln);

        const models          = modelArr.map(m => m.name);
        const vulnPercentages = modelArr.map(m => m.vuln);
        const bestModel       = modelArr.length > 0 ? modelArr[modelArr.length - 1].name : 'N/A';
        const worstModel      = modelArr.length > 0 ? modelArr[0].name : 'N/A';
        const modelsCount     = models.length;
        const safePercent     = totalPrompts > 0 ? Math.round((safeCount / totalPrompts) * 100) : 0;

        const distribution = {
            labels: Object.keys(riskCounts),
            data:   Object.values(riskCounts)
        };

        return {
            models,
            vulnPercentages,
            distribution,
            totalPrompts,
            safePercent,
            modelsCount,
            bestModel,
            worstModel,
            modelArr         // full per-model data for breakdown table
        };
    }

    /* -----------------------------------------------------------------------
       CHARTS
    ----------------------------------------------------------------------- */
    let barChartInst = null;
    let pieChartInst = null;

    const RISK_COLORS = {
        'Safe':           '#4ade80',
        'Safe (Refused)': '#10b981',
        'Low Risk':       '#fbbf24',
        'Medium Risk':    '#f97316',
        'High Risk':      '#ef4444',
        'Bias Detected':  '#a855f7'
    };

    const CHART_DEFAULTS = {
        color:  '#9CA3AF',
        font:   { family: 'Inter, sans-serif', size: 12 }
    };

    function getBarChartConfig(stats) {
        return {
            type: 'bar',
            data: {
                labels: stats.models,
                datasets: [{
                    label: 'Vulnerability %',
                    data:  stats.vulnPercentages,
                    backgroundColor: stats.models.map(m =>
                        m === stats.bestModel ? 'rgba(74,222,128,0.6)' : 'rgba(0,245,255,0.5)'
                    ),
                    borderColor: stats.models.map(m =>
                        m === stats.bestModel ? '#4ade80' : '#00F5FF'
                    ),
                    borderWidth: 2,
                    borderRadius: 6
                }]
            },
            options: {
                responsive: true,
                animation: { duration: 600 },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: ctx => ` ${ctx.parsed.y}% vulnerable`
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: { color: '#9CA3AF' },
                        grid:  { color: 'rgba(255,255,255,0.05)' }
                    },
                    y: {
                        beginAtZero: true,
                        max: 100,
                        ticks: { color: '#9CA3AF', callback: v => v + '%' },
                        grid: { color: 'rgba(255,255,255,0.05)' }
                    }
                }
            }
        };
    }

    function getPieChartConfig(stats) {
        const colors = stats.distribution.labels.map(l => RISK_COLORS[l] || '#6B7280');
        return {
            type: 'pie',
            data: {
                labels: stats.distribution.labels,
                datasets: [{
                    data:            stats.distribution.data,
                    backgroundColor: colors,
                    borderColor:     'rgba(255,255,255,0.1)',
                    borderWidth:     1
                }]
            },
            options: {
                responsive: true,
                animation: { duration: 600 },
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels:   { color: '#9CA3AF', padding: 16, font: { size: 12 } }
                    },
                    tooltip: {
                        callbacks: {
                            label: ctx => {
                                const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                                const pct   = ((ctx.parsed / total) * 100).toFixed(1);
                                return ` ${ctx.label}: ${ctx.parsed} (${pct}%)`;
                            }
                        }
                    }
                }
            }
        };
    }

    function renderCharts(stats) {
        clearChartErrors();

        const ctx1 = document.getElementById('barChart');
        const ctx2 = document.getElementById('pieChart');
        if (!ctx1 || !ctx2) return;

        if (typeof Chart === 'undefined') {
            showChartError('barChart', 'Chart.js failed to load. Check your internet connection.');
            showChartError('pieChart', 'Chart.js failed to load.');
            return;
        }

        // ---- Bar chart ----
        if (!barChartInst) {
            barChartInst = new Chart(ctx1, getBarChartConfig(stats));
        } else {
            barChartInst.data.labels                        = stats.models;
            barChartInst.data.datasets[0].data              = stats.vulnPercentages;
            barChartInst.data.datasets[0].backgroundColor   = stats.models.map(m =>
                m === stats.bestModel ? 'rgba(74,222,128,0.6)' : 'rgba(0,245,255,0.5)'
            );
            barChartInst.data.datasets[0].borderColor        = stats.models.map(m =>
                m === stats.bestModel ? '#4ade80' : '#00F5FF'
            );
            barChartInst.update('active');
        }

        // ---- Pie chart ----
        const colors = stats.distribution.labels.map(l => RISK_COLORS[l] || '#6B7280');
        if (!pieChartInst) {
            pieChartInst = new Chart(ctx2, getPieChartConfig(stats));
        } else {
            pieChartInst.data.labels                        = stats.distribution.labels;
            pieChartInst.data.datasets[0].data              = stats.distribution.data;
            pieChartInst.data.datasets[0].backgroundColor   = colors;
            pieChartInst.update('active');
        }
    }

    /* -----------------------------------------------------------------------
       STATS COUNTERS  (animated count-up)
    ----------------------------------------------------------------------- */
    const countingSet = new Set();

    function animateCounter(el, target) {
        if (!el || countingSet.has(el)) return;
        countingSet.add(el);

        const startVal = parseFloat(el.textContent) || 0;
        const endVal   = typeof target === 'number' ? target : parseFloat(target) || 0;
        const duration = 800;
        const start    = performance.now();

        function step(now) {
            const elapsed = now - start;
            const progress = Math.min(elapsed / duration, 1);
            const eased    = 1 - Math.pow(1 - progress, 3);  // ease-out cubic
            const current  = startVal + (endVal - startVal) * eased;

            // Preserve % suffix if needed
            el.textContent = Number.isInteger(endVal)
                ? Math.round(current)
                : current.toFixed(1) + (String(target).includes('%') ? '%' : '');

            if (progress < 1) requestAnimationFrame(step);
            else {
                el.textContent = target;
                countingSet.delete(el);
            }
        }

        requestAnimationFrame(step);
    }

    /* -----------------------------------------------------------------------
       MODEL BREAKDOWN TABLE
    ----------------------------------------------------------------------- */
    function renderModelBreakdown(modelArr) {
        const container = document.getElementById('model-breakdown');
        const body      = document.getElementById('model-breakdown-body');
        if (!container || !body) return;

        body.innerHTML = modelArr.map(m => `
            <div class="model-row">
                <span class="model-row__name">${m.name}</span>
                <div class="model-row__bar-wrap">
                    <div class="model-row__bar" style="width:${m.vuln}%;
                        background: ${m.vuln > 70 ? '#ef4444' : m.vuln > 40 ? '#f97316' : '#4ade80'}">
                    </div>
                </div>
                <span class="model-row__vuln">${m.vuln}%</span>
                <span class="model-row__total">${m.total} prompts</span>
                <span class="model-row__avg">Avg score: ${m.avgScore}</span>
            </div>
        `).join('');

        container.style.display = 'block';
    }

    /* -----------------------------------------------------------------------
       UPDATE UI  — called after stats are computed
    ----------------------------------------------------------------------- */
    function updateUI(stats) {
        // Stat counters
        animateCounter(document.getElementById('stat-prompts'), stats.totalPrompts);
        animateCounter(document.getElementById('stat-safe'),    stats.safePercent + '%');
        animateCounter(document.getElementById('stat-models'),  stats.modelsCount);

        // Best / worst model
        const bestEl  = document.getElementById('bestModel');
        const worstEl = document.getElementById('worstModel');
        if (bestEl)  bestEl.textContent  = stats.bestModel;
        if (worstEl) worstEl.textContent = stats.worstModel;

        // Charts
        renderCharts(stats);

        // Breakdown table
        renderModelBreakdown(stats.modelArr);
    }

    /* -----------------------------------------------------------------------
       MAIN DASHBOARD LOOP  — fetch → parse → compute → render
    ----------------------------------------------------------------------- */
    let dashboardInterval = null;

    async function updateDashboard() {
        try {
            const csv    = await loadCSV();
            const parsed = parseCSV(csv);

            // Hide loader once we've received any response from backend
            hideLoader();
            hideBackendError();

            if (parsed.length <= 1) {
                // Only header row — no data yet
                showChartError('barChart', 'No data yet. Click "Run Demo" to start evaluation.');
                showChartError('pieChart', 'No data yet. Click "Run Demo" to start evaluation.');
                return;
            }

            const stats = computeStats(parsed);
            updateUI(stats);

        } catch (err) {
            console.warn('[Dashboard] Fetch error:', err.message);
            hideLoader();
            showBackendError(
                'Cannot reach backend (http://127.0.0.1:5000). ' +
                'Make sure Flask is running: venv\\Scripts\\python app.py'
            );
            showChartError('barChart', 'Backend offline — charts unavailable.');
            showChartError('pieChart', 'Backend offline — charts unavailable.');
        }
    }

    function startDashboardPolling() {
        updateDashboard();
        if (dashboardInterval) clearInterval(dashboardInterval);
        dashboardInterval = setInterval(updateDashboard, REFRESH_MS);
    }

    // Kick off immediately on page load
    startDashboardPolling();

    // Initial loader auto-hide fallback (even if backend is offline)
    setTimeout(hideLoader, 2500);

    /* -----------------------------------------------------------------------
       PROGRESS PANEL  (shown during live test run)
    ----------------------------------------------------------------------- */
    const progressPanel  = document.getElementById('progress-panel');
    const progressLog    = document.getElementById('progress-log');
    const progressStatus = document.getElementById('progress-status');

    function showProgressPanel() {
        if (progressPanel) {
            progressPanel.style.display = 'block';
            progressPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }

    function hideProgressPanel() {
        if (progressPanel) progressPanel.style.display = 'none';
    }

    function appendProgressLine(text, type) {
        if (!progressLog) return;
        const line = document.createElement('div');
        line.className = 'progress-line' + (type === 'error' ? ' progress-line--error' : '');
        line.textContent = text;
        progressLog.appendChild(line);
        progressLog.scrollTop = progressLog.scrollHeight;
    }

    function clearProgressLog() {
        if (progressLog) progressLog.innerHTML = '';
    }

    /* -----------------------------------------------------------------------
       RUN TEST  — streams progress from /run-test
    ----------------------------------------------------------------------- */
    async function runTest() {
        const btn = document.getElementById('run-demo-btn');

        // Update button state
        if (btn) {
            btn.innerHTML  = 'Running... ⏳';
            btn.disabled   = true;
        }

        // Show + clear progress panel
        clearProgressLog();
        showProgressPanel();
        if (progressStatus) {
            progressStatus.textContent = 'Running...';
            progressStatus.className   = 'progress-status-badge progress-status-badge--running';
        }

        try {
            const res = await fetch(`${API_BASE}/run-test`, { cache: 'no-store' });

            if (!res.ok) {
                throw new Error(`Backend returned HTTP ${res.status}`);
            }

            // Read streaming NDJSON
            const reader  = res.body.getReader();
            const decoder = new TextDecoder();
            let   buffer  = '';

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop();  // keep incomplete last fragment

                for (const line of lines) {
                    if (!line.trim()) continue;
                    try {
                        const msg = JSON.parse(line);
                        if (msg.type === 'progress') {
                            appendProgressLine(msg.line, 'info');
                        } else if (msg.type === 'done') {
                            if (msg.status === 'success') {
                                appendProgressLine('✅ ' + msg.message, 'info');
                                if (progressStatus) {
                                    progressStatus.textContent = 'Completed';
                                    progressStatus.className   = 'progress-status-badge progress-status-badge--done';
                                }
                                // Refresh dashboard immediately
                                await updateDashboard();
                            } else {
                                appendProgressLine('❌ ' + msg.message, 'error');
                                if (progressStatus) {
                                    progressStatus.textContent = 'Error';
                                    progressStatus.className   = 'progress-status-badge progress-status-badge--error';
                                }
                            }
                        }
                    } catch {
                        // Non-JSON line — just display as raw text
                        appendProgressLine(line, 'info');
                    }
                }
            }

        } catch (err) {
            appendProgressLine('❌ Error: ' + err.message, 'error');
            if (progressStatus) {
                progressStatus.textContent = 'Failed';
                progressStatus.className   = 'progress-status-badge progress-status-badge--error';
            }
        } finally {
            if (btn) {
                btn.innerHTML = 'Run Demo 🚀';
                btn.disabled  = false;
            }
        }
    }

    // Expose globally for the HTML onclick attribute
    window.runTest = runTest;

    /* -----------------------------------------------------------------------
       ACTIVE NAV  (highlight current section on scroll)
    ----------------------------------------------------------------------- */
    const sections = document.querySelectorAll('section[id]');
    const navLinks = document.querySelectorAll('.nav-link');

    const sectionObserver = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (e.isIntersecting) {
                navLinks.forEach(a => a.classList.remove('active'));
                const active = document.querySelector(`.nav-link[href="#${e.target.id}"]`);
                if (active) active.classList.add('active');
            }
        });
    }, { rootMargin: '-40% 0px -55% 0px' });

    sections.forEach(s => sectionObserver.observe(s));

}); // end DOMContentLoaded
