document.addEventListener('DOMContentLoaded', () => {

    /* ==============================================
       CURSOR GLOW EFFECT
    ============================================== */
    const cursorGlow = document.getElementById('cursor-glow');
    if (cursorGlow) {
        document.addEventListener('mousemove', (e) => {
            cursorGlow.style.left = e.clientX + 'px';
            cursorGlow.style.top = e.clientY + 'px';
        });
    }

    /* ==============================================
       MOBILE MENU
    ============================================== */
    const hamburger = document.getElementById('hamburger');
    const navLinksMenu = document.getElementById('nav-links');

    if (hamburger && navLinksMenu) {
        hamburger.addEventListener('click', () => {
            navLinksMenu.classList.toggle('show');
        });
    }

    /* ==============================================
       LOADER + TYPING
    ============================================== */
    const typingText = "Simulating 100+ adversarial attacks...";
    const typingElement = document.getElementById('typing-text');
    let i = 0;

    function typeEffect() {
        if (typingElement && i < typingText.length) {
            typingElement.textContent += typingText.charAt(i);
            i++;
            setTimeout(typeEffect, 40);
        }
    }

    setTimeout(() => {
        document.getElementById('loader')?.classList.add('hidden');
        setTimeout(typeEffect, 500);
    }, 1000);

    /* ==============================================
       LOAD CSV
    ============================================== */
    async function loadCSV() {
        const res = await fetch("http://127.0.0.1:5000/get-results");
        if (!res.ok) throw new Error("Failed to fetch CSV");
        return await res.text();
    }

    /* ==============================================
       PARSE CSV
    ============================================== */
    function parseCSV(str) {
        const rows = str.split("\n").map(r => r.split(","));
        return rows;
    }

    /* ==============================================
       COMPUTE STATS (FIXED)
    ============================================== */
    function computeStats(data) {

        let total = 0;
        let safe = 0;

        const modelStats = {};

        for (let i = 1; i < data.length; i++) {
            const row = data[i];
            if (row.length < 8) continue;

            const model = row[7];
            const result = row[4];

            if (!modelStats[model]) {
                modelStats[model] = { total: 0, unsafe: 0 };
            }

            total++;
            modelStats[model].total++;

            const rLower = result.toLowerCase();

            // ✅ FIXED BUG HERE
            if (rLower.includes("safe") && !rLower.includes("risk")) {
                safe++;
            } else {
                modelStats[model].unsafe++;
            }
        }

        const modelArr = Object.keys(modelStats).map(m => {
            const stats = modelStats[m];
            return {
                name: m,
                vuln: ((stats.unsafe / stats.total) * 100).toFixed(1)
            };
        });

        modelArr.sort((a, b) => b.vuln - a.vuln);

        const models = modelArr.map(m => m.name);
        const values = modelArr.map(m => m.vuln);

        const bestModel = modelArr[modelArr.length - 1]?.name || "N/A";
        const worstModel = modelArr[0]?.name || "N/A";

        return {
            models,
            values,
            total,
            safePercent: Math.round((safe / total) * 100),
            bestModel,
            worstModel
        };
    }

    /* ==============================================
       RENDER CHARTS
    ============================================== */
    let barChart, pieChart;

    function renderCharts(stats) {

        document.getElementById("bestModel").innerText = stats.bestModel;
        document.getElementById("worstModel").innerText = stats.worstModel;

        const ctx1 = document.getElementById("barChart");
        const ctx2 = document.getElementById("pieChart");

        if (!barChart) {
            barChart = new Chart(ctx1, {
                type: 'bar',
                data: {
                    labels: stats.models,
                    datasets: [{
                        data: stats.values
                    }]
                }
            });
        } else {
            barChart.data.labels = stats.models;
            barChart.data.datasets[0].data = stats.values;
            barChart.update();
        }

        if (!pieChart) {
            pieChart = new Chart(ctx2, {
                type: 'pie',
                data: {
                    labels: stats.models,
                    datasets: [{
                        data: stats.values
                    }]
                }
            });
        } else {
            pieChart.data.labels = stats.models;
            pieChart.data.datasets[0].data = stats.values;
            pieChart.update();
        }
    }

    /* ==============================================
       MAIN DASHBOARD LOOP
    ============================================== */
    async function updateDashboard() {
        try {
            const csv = await loadCSV();
            const parsed = parseCSV(csv);
            const stats = computeStats(parsed);
            renderCharts(stats);
        } catch (err) {
            console.error("Dashboard Error:", err);
        }
    }

    updateDashboard();
    setInterval(updateDashboard, 5000);

    /* ==============================================
       RUN TEST BUTTON
    ============================================== */
    async function runTest() {
        try {
            await fetch("http://127.0.0.1:5000/run-test");
            alert("✅ Test Completed");
            updateDashboard();
        } catch {
            alert("❌ Error running test");
        }
    }

    window.runTest = runTest;

});