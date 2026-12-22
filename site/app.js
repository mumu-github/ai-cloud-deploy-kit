/**
 * MUMU 开源 AI 云主机配型与报价计算器核心脚本
 * 零第三方框架依赖，支持 HTTP(S) / GitHub Pages 动态加载 pricing-data.json，
 * 本地 file:// 模式直接读取内置数据快照。
 *
 * 价格比较原则：
 * - 任何价格为 null（未确认 / 官网实时询价）的档位标注为待询价或活动已结束，严禁参与最低价计算或被标为「更省」。
 * - 仅当阿里云与腾讯云在当前所选周期均有已核实数字报价时，才展示「更省」徽章。
 */
(function () {
  "use strict";

  const defaults = {
    selectedProjects: ["openwebui"],
    users: "personal", // personal | team | prod
    identity: "new", // new | returning
    duration: "1y" // 1y | 3y
  };
  const state = {
    ...defaults,
    data: null,
    usingFallback: false
  };

  function getConfig() {
    return window.MUMU_CPS_CONFIG;
  }

  function isPlaceholderUrl(url) {
    if (!url || typeof url !== "string") return true;
    const trimmed = url.trim();
    if (!trimmed) return true;
    if (/REPLACE_WITH|YOUR_|PLACEHOLDER|\{\{/i.test(trimmed)) return true;
    return !/^https?:\/\//i.test(trimmed);
  }

  function isConfirmedPrice(val) {
    return typeof val === "number" && Number.isFinite(val);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatYuan(num) {
    if (!isConfirmedPrice(num)) return "未确认";
    return "¥" + Number(num).toLocaleString("zh-CN");
  }

  // 根据勾选项目与并发规模计算所需 CPU / 内存 / 磁盘 / Swap
  function computeRequirement(data) {
    const selected = data.projects.filter((p) => state.selectedProjects.includes(p.id));
    const hasComfy = selected.some((p) => p.id === "comfyui");
    const cpuProjects = selected.filter((p) => !p.requiresGpu);

    if (cpuProjects.length === 0 && hasComfy) {
      return {
        selected,
        hasComfy: true,
        onlyComfy: true,
        minCpu: 2,
        minRamGb: 4,
        recCpu: 4,
        recRamGb: 8,
        diskGb: 60,
        swapGb: 4,
        note: "ComfyUI 生图强依赖独立 NVIDIA 显卡（官方最低 4GB VRAM + 8GB RAM 借模型卸载运行，流畅推荐 8~16GB+ VRAM）。下方普通 CPU 云主机仅适合充当 API 调度中控或反向代理网关，切勿用于直接 --cpu 跑图。"
      };
    }

    let rawMinCpu = 0;
    let rawMinRam = 0;
    let rawRecCpu = 0;
    let rawRecRam = 0;
    let totalDisk = 15;
    let maxSwap = 2;

    cpuProjects.forEach((p, idx) => {
      if (idx === 0) {
        rawMinCpu += p.minCpu;
        rawMinRam += p.minRamGb;
        rawRecCpu += p.recCpu;
        rawRecRam += p.recRamGb;
      } else {
        rawMinCpu += Math.max(1, Math.round(p.minCpu * 0.7));
        rawMinRam += p.minRamGb * 0.85;
        rawRecCpu += Math.max(1, Math.round(p.recCpu * 0.75));
        rawRecRam += p.recRamGb * 0.85;
      }
      totalDisk += p.diskGb;
      if (p.swapGb > maxSwap) maxSwap = p.swapGb;
    });

    let teamRamBoost = 0;
    let teamCpuBoost = 0;
    if (state.users === "team") {
      teamCpuBoost = 1;
      teamRamBoost = 2;
      totalDisk += 15;
    } else if (state.users === "prod") {
      teamCpuBoost = 2;
      teamRamBoost = 4;
      totalDisk += 35;
    }

    const tiers = [
      { cpu: 2, ram: 2 },
      { cpu: 2, ram: 4 },
      { cpu: 4, ram: 8 },
      { cpu: 8, ram: 16 }
    ];

    function snapTier(needCpu, needRam) {
      for (let i = 0; i < tiers.length; i++) {
        if (tiers[i].cpu >= needCpu && tiers[i].ram >= needRam) {
          return tiers[i];
        }
      }
      return tiers[tiers.length - 1];
    }

    const hasDify = cpuProjects.some((p) => p.id === "dify");
    const minTier = snapTier(
      Math.max(2, Math.ceil(rawMinCpu + (state.users === "prod" ? 2 : 0))),
      Math.max(hasDify ? 4 : 2, Math.ceil(rawMinRam + (state.users === "prod" ? 2 : 0)))
    );

    const recTier = snapTier(
      Math.max(minTier.cpu, Math.ceil(rawRecCpu + teamCpuBoost)),
      Math.max(minTier.ram, Math.ceil(rawRecRam + teamRamBoost))
    );

    const swapGb = recTier.ram <= 2 ? 2 : 4;
    const diskGb = Math.max(40, Math.ceil(totalDisk / 10) * 10);

    let note = "";
    if (hasDify && minTier.ram === 4 && recTier.ram >= 8) {
      note = "Dify 1.21.0 官方最低门槛为 2核 4GiB 内存（且要求 Docker Compose >= v2.35.0）：2核4G + 4G Swap 仅建议个人低频体验，小团队或带 RAG 知识库推荐直接上 4核8G 防 OOM。";
    } else if (recTier.ram === 2) {
      note = "2核2G 可用于轻量试用，建议重点核对续费政策与活动有效期。";
    } else if (recTier.ram === 4) {
      note = "当前组合推荐 2核4G 或 4核4G 起步并开启 2~4G Swap 作为缓冲；如需长期持有，请对比 3 年套餐与次年续费成本。";
    } else if (recTier.ram === 8) {
      note = "多并发或含 Dify 知识库推荐 4核8G 起步，内存更充裕以降低 Weaviate 与 Worker 触发 OOM 重启的风险。";
    } else {
      note = "已达到表中最高档 8 核 16 GB。多人并发或同机部署时，实际用量可能更高，建议先压测。";
    }

    if (hasComfy) {
      note += "（已检测到同时勾选 ComfyUI：下方推荐为 CPU 业务层主机，生图推理请拆分至独立 GPU 实例或本地显卡节点。）";
    }

    return {
      selected,
      hasComfy,
      onlyComfy: false,
      minCpu: minTier.cpu,
      minRamGb: minTier.ram,
      recCpu: recTier.cpu,
      recRamGb: recTier.ram,
      diskGb,
      swapGb,
      note
    };
  }

  function getPlanCost(plan, identity, duration) {
    const firstYear = identity === "new" ? plan.price1yNew : plan.price1yReturning;
    const threeYear = identity === "new" ? plan.price3yNew : plan.price3yReturning;
    const renewal1y = plan.renewalEstimate1y;
    const compareTotal = duration === "3y" ? threeYear : firstYear;
    return {
      firstYear: isConfirmedPrice(firstYear) ? firstYear : null,
      threeYear: isConfirmedPrice(threeYear) ? threeYear : null,
      renewal1y: isConfirmedPrice(renewal1y) ? renewal1y : null,
      compareTotal: isConfirmedPrice(compareTotal) ? compareTotal : null
    };
  }

  // 为单个云厂商挑选最匹配机型：
  // 1) 未确认价格（null）绝不作为 0 元参与最低价比较；
  // 2) 优先在已核实报价候选中选最低价，若均未确认则按算力最贴近目标档位 + 是否续费同价选展示卡。
  function pickBestPlan(plans, provider, req) {
    const pool = plans.filter((p) => p.provider === provider);
    const identityPool =
      state.identity === "returning"
        ? pool.filter((p) => p.eligible !== "new")
        : pool;

    let candidates = identityPool.filter(
      (p) => p.cpu >= req.recCpu && p.ramGb >= req.recRamGb
    );
    let fitTag = "满足推荐配置";

    if (candidates.length === 0) {
      candidates = identityPool.filter(
        (p) => p.cpu >= req.minCpu && p.ramGb >= req.minRamGb
      );
      fitTag = "满足最低可用配置（建议开启 Swap）";
    }
    if (candidates.length === 0) {
      candidates = identityPool.slice();
      fitTag = "当前池最高规格参考";
    }

    const confirmed = candidates.filter((p) =>
      isConfirmedPrice(getPlanCost(p, state.identity, state.duration).compareTotal)
    );

    if (confirmed.length > 0) {
      confirmed.sort((a, b) => {
        const ca = getPlanCost(a, state.identity, state.duration).compareTotal;
        const cb = getPlanCost(b, state.identity, state.duration).compareTotal;
        if (ca !== cb) return ca - cb;
        return (b.renewalSamePrice ? 1 : 0) - (a.renewalSamePrice ? 1 : 0);
      });
      return {
        plan: confirmed[0],
        fitTag,
        cost: getPlanCost(confirmed[0], state.identity, state.duration)
      };
    }

    // 均无当前周期确认价时：优先选算力最贴近目标规格（避免 2C2G/2C4G 需求跳到 8C16G），其次优先有续费同价标记
    candidates.sort((a, b) => {
      if (a.ramGb !== b.ramGb) return a.ramGb - b.ramGb;
      if (a.cpu !== b.cpu) return a.cpu - b.cpu;
      return (b.renewalSamePrice ? 1 : 0) - (a.renewalSamePrice ? 1 : 0);
    });

    return {
      plan: candidates[0],
      fitTag: fitTag + "（当前周期价格未确认）",
      cost: getPlanCost(candidates[0], state.identity, state.duration)
    };
  }

  const icons = {
    openwebui: '<g fill="currentColor"><circle cx="11" cy="18" r="9"/><rect x="23" y="9" width="10" height="18" rx="2"/></g>',
    n8n: '<g stroke="#ec476b" stroke-width="3" fill="none"><path d="M7 19h6l6-10h8M13 19l6 9h8"/><circle cx="5" cy="19" r="3"/><circle cx="13" cy="19" r="3" fill="white"/><circle cx="29" cy="9" r="3.5"/><circle cx="29" cy="28" r="3.5"/></g>',
    dify: '<path fill="#2162ff" d="M1 8h16l8 6-1-7 11 9-6 1C28 26 20 31 8 31l7-9z"/><path fill="#83b3ff" d="M1 8l17 9-3 5zM12 3l11 6-1 4z"/>',
    comfyui: '<g fill="none" stroke="#5552bd" stroke-width="3"><path d="M9 11h9v14h9M18 11h9M18 25H9"/><rect x="2" y="6" width="8" height="10" rx="2"/><rect x="26" y="6" width="8" height="10" rx="2"/><rect x="2" y="20" width="8" height="10" rx="2"/><rect x="26" y="20" width="8" height="10" rx="2"/></g>',
    aliyun: '<path fill="#f60" d="M13 6 9 10H5v16h4l4 4H5a5 5 0 0 1-5-5V11a5 5 0 0 1 5-5zm10 0h8a5 5 0 0 1 5 5v14a5 5 0 0 1-5 5h-8l4-4h4V10h-4zM10 16h16v4H10z"/>',
    tencent: '<g fill="none" stroke-width="4.3" stroke-linecap="round"><path stroke="#0876fa" d="M14 28H9a7 7 0 0 1-1-14 10 10 0 0 1 18-3"/><path stroke="#00a8dc" d="m10 28 12-13a7.5 7.5 0 1 1 5 13H14"/></g>'
  };
  const purpose = { openwebui: "对话界面", n8n: "自动化工作流", dify: "知识库与应用", comfyui: "图像生成 · GPU" };
  const el = id => document.getElementById(id);
  const icon = id => `<svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36">${icons[id] || ""}</svg>`;

  function renderHeader(config, data) {
    document.title = config.site.title;
    el("verified-date-badge").textContent = (data.verifiedDate || config.site.priceVerifiedDate) + " 核价";
    el("footer-disclosure").textContent = config.disclosure.fullText;
    el("footer-icp").hidden = !config.site.icpBeian;
    el("footer-icp").textContent = config.site.icpBeian;
    el("fallback-notice").hidden = !state.usingFallback;
    if (location.protocol === "file:") el("share").lastChild.textContent = "复制配置";
    const url = config.site.repoUrl;
    if (!isPlaceholderUrl(url)) {
      el("repo").href = url;
      el("download").href = url + "/archive/refs/heads/main.zip";
    } else {
      el("repo").hidden = el("download").hidden = true;
    }
  }

  function renderProjects(data) {
    const grid = el("project-grid");
    if (!grid.children.length) {
      grid.innerHTML = data.projects.map(p => `
        <button class="project-card" data-project-id="${escapeHtml(p.id)}">
          ${icon(p.id)}<span>${escapeHtml(p.shortName)}<small>${purpose[p.id] || ""}</small></span>
          <i aria-hidden="true"></i>
        </button>`).join("");
      grid.addEventListener("click", event => {
        const btn = event.target.closest("[data-project-id]");
        if (!btn) return;
        const id = btn.dataset.projectId;
        if (!el("combine").checked) {
          state.selectedProjects = [id];
        } else if (state.selectedProjects.includes(id)) {
          if (state.selectedProjects.length === 1) {
            el("selection").textContent = "至少保留一项，先选其他项目";
            return;
          }
          state.selectedProjects = state.selectedProjects.filter(key => key !== id);
        } else {
          state.selectedProjects = [...state.selectedProjects, id];
        }
        renderAll();
      });
    }
    for (const btn of grid.children) {
      btn.setAttribute("aria-pressed", state.selectedProjects.includes(btn.dataset.projectId));
    }
    el("selection").textContent = "";
  }

  function renderSizing(req) {
    el("rec-label").textContent = req.hasComfy ? "CPU 服务配置" : "推荐配置";
    el("comfy-warning").hidden = !req.hasComfy;
    el("metric-rec").innerHTML = `${req.recCpu}<small>核</small>${req.recRamGb}<small>GB</small>`;
    el("metric-min").textContent = req.minCpu + " 核 " + req.minRamGb + " GB";
    el("metric-swap").textContent = req.swapGb + " GB Swap";
    el("metric-disk").textContent = req.diskGb + " GB+ SSD";
    el("result").dataset.ram = req.recRamGb;
    el("sizing-note").textContent = req.note;
    el("samples").innerHTML = req.selected.map(p => `<p><b>${escapeHtml(p.shortName)}</b> ${escapeHtml(p.summary)}</p>`).join("") +
      "<p>内存为本机 Docker Desktop 容器采样，不含系统开销，未测云端峰值。磁盘估算含镜像、日志与数据。</p>";
  }

  function buildCloudCardHtml(pick, otherCost, providerKey, config) {
    const {plan: p, cost: c} = pick;
    const confirmed = isConfirmedPrice(c.compareTotal);
    const winner = confirmed && isConfirmedPrice(otherCost.compareTotal) && c.compareTotal < otherCost.compareTotal;
    const provider = config[providerKey];
    const period = state.duration === "3y" ? "3 年" : "年";
    const price = confirmed ? `${formatYuan(c.compareTotal)}<small> / ${period}</small>` : p.expired ? "活动已结束" : "待询价";
    const condition = p.id.endsWith("-ent") ? "仅企业新客" : p.eligible === "new" ? "限新客" : "";
    return `<article data-provider="${providerKey}" data-plan-id="${escapeHtml(p.id)}" data-price-confirmed="${confirmed}">
      <details>
        <summary>
          ${icon(providerKey)}<strong>${escapeHtml(p.providerName)}</strong>
          <span class="model">${p.cpu} 核 ${p.ramGb} GB ${condition ? "<small>" + condition + "</small>" : ""}</span>
          <span class="amount ${confirmed ? "known" : ""}">${winner ? "<em>更省</em>" : ""}${price}</span>
        </summary>
        <div class="terms">
          <b>${escapeHtml(p.name)}</b>
          <p>${escapeHtml(pick.fitTag)} · ${escapeHtml(p.disk)} · ${escapeHtml(p.bandwidth)} · ${escapeHtml(p.traffic)}</p>
          <p>1 年 ${formatYuan(c.firstYear)}　3 年 ${formatYuan(c.threeYear)}　续费 / 年 ${formatYuan(c.renewal1y)}</p>
          <p>${escapeHtml(p.renewalTag)}<br>${escapeHtml(p.validUntil)}</p>
          <p>${escapeHtml(p.price1yNewNote)} ${escapeHtml(p.bestFor)}</p>
        </div>
      </details>
      <button class="visit" data-cta-provider="${providerKey}" aria-label="${escapeHtml(provider.buttonText)}" title="${escapeHtml(provider.buttonText)}">官网 ↗</button>
    </article>`;
  }

  function renderComparison(data, req, config) {
    const aliPick = pickBestPlan(data.plans, "aliyun", req);
    const txPick = pickBestPlan(data.plans, "tencent", req);

    const grid = document.getElementById("compare-grid");
    const expanded = new Set([...grid.querySelectorAll("details[open]")].map(d => d.parentElement.dataset.provider));
    const confirmed = [aliPick, txPick].filter(x => isConfirmedPrice(x.cost.compareTotal)).length;
    el("disclaimer").textContent = ["暂无确认价，请到官网询价", "仅一家有公开价，暂不比价", "按所选周期比较，续费另计"][confirmed];
    grid.innerHTML =
      buildCloudCardHtml(aliPick, txPick.cost, "aliyun", config) +
      buildCloudCardHtml(txPick, aliPick.cost, "tencent", config);

    for (const row of grid.children) row.querySelector("details").open = expanded.has(row.dataset.provider);
    grid.querySelectorAll("[data-cta-provider]").forEach((btn) => {
      btn.addEventListener("click", function () {
        const providerKey = this.getAttribute("data-cta-provider");
        handleCtaClick(providerKey, config);
      });
    });
  }

  function renderCatalogTable(data) {
    const tbody = document.getElementById("catalog-tbody");
    const titles = document.querySelectorAll("#prices th");
    tbody.innerHTML = data.plans
      .map((p) => {
        return (
          "<tr>" +
          "<td><strong>" +
          escapeHtml(p.providerName) +
          "</strong></td>" +
          "<td>" +
          escapeHtml(p.name) +
          "</td>" +
          "<td>" +
          p.cpu +
          "C" +
          p.ramGb +
          "G / " +
          escapeHtml(p.disk) +
          "</td>" +
          "<td>" +
          escapeHtml(p.bandwidth) +
          " / " +
          escapeHtml(p.traffic) +
          "</td>" +
          "<td>" +
          formatYuan(p.price1yNew) +
          "</td>" +
          "<td>" +
          formatYuan(p.price3yNew) +
          "</td>" +
          "<td>" +
          escapeHtml(p.validUntil || "见实时页") +
          "</td>" +
          "<td>" +
          escapeHtml(p.renewalTag) +
          "</td>" +
          "</tr>"
        );
      })
      .join("");
    for (const row of tbody.rows) {
      for (const cell of row.cells) cell.dataset.label = titles[cell.cellIndex].textContent;
    }
  }

  function renderDeployGuides(req) {
    const container = document.getElementById("deploy-list");
    const repo = getConfig().site.repoUrl;
    container.innerHTML = req.selected
      .map((p) => {
        const commands = p.quickCommands.map(line =>
          '<span' + (line.startsWith("#") ? ' class="comment"' : '') + '>' + escapeHtml(line) + '</span>'
        ).join("\n");
        const pitfallsHtml = p.pitfalls
          .map((tip) => "<li>" + escapeHtml(tip) + "</li>")
          .join("");
        return (
          '<div class="deploy-item">' +
          '<div class="deploy-item-head">' +
          '<span class="deploy-item-title">' + icon(p.id) +
          escapeHtml(p.name) +
          (p.requiresGpu ? " · 参考命令（未实测）" : " · 新装命令") + "</span>" +
          (p.templatePath && !isPlaceholderUrl(repo) ?
            '<a class="manual" target="_blank" rel="noopener noreferrer" href="' + escapeHtml(repo + "/tree/main/" + p.templatePath.replace(/^\.\.\//, "")) + '">安装说明 ↗</a>' : "") +
          '<button type="button" class="copy-btn" data-copy-id="' +
          escapeHtml(p.id) +
          '">复制命令</button>' +
          "</div>" +
          '<pre class="code-block" id="cmd-' +
          escapeHtml(p.id) +
          '">' +
          commands +
          "</pre>" +
          '<details><summary>安装前注意事项</summary><ul class="pitfall-list">' +
          pitfallsHtml +
          "</ul></details>" +
          "</div>"
        );
      })
      .join("");

    container.querySelectorAll(".copy-btn").forEach((btn) => {
      btn.addEventListener("click", function () {
        const id = this.getAttribute("data-copy-id");
        const codeEl = document.getElementById("cmd-" + id);
        if (!codeEl) return;
        const text = codeEl.textContent || "";
        copyToClipboard(text, this);
      });
    });
  }

  function copyToClipboard(text, btnEl) {
    if (btnEl.classList.contains("copied")) return;
    const origin = btnEl.innerHTML;
    function markCopied(ok = true) {
      btnEl.textContent = ok ? (btnEl.id === "share" && location.protocol !== "file:" ? "链接已复制" : "已复制 ✓") : "复制失败";
      btnEl.classList.add("copied");
      setTimeout(function () {
        btnEl.innerHTML = origin;
        btnEl.classList.remove("copied");
      }, 1800);
    }

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(markCopied).catch(function () {
        fallbackCopy(text, markCopied);
      });
    } else {
      fallbackCopy(text, markCopied);
    }
  }

  function fallbackCopy(text, onSuccess) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try {
      onSuccess(document.execCommand("copy"));
    } catch (_e) {
      onSuccess(false);
    } finally {
      document.body.removeChild(ta);
    }
  }

  function handleCtaClick(providerKey, config) {
    const providerCfg = config[providerKey];
    if (!providerCfg) return;

    if (!isPlaceholderUrl(providerCfg.priceUrl)) {
      window.open(providerCfg.priceUrl, "_blank", "noopener,noreferrer");
    }
  }

  function bindActions(data) {
    const params = new URLSearchParams(location.search);
    const ids = (params.get("projects") || "").split(",");
    const selection = data.projects.filter(p => ids.includes(p.id));
    if (selection.length) state.selectedProjects = selection.map(p => p.id);
    for (const group of document.querySelectorAll("[data-control]")) {
      const key = group.dataset.control;
      if (Array.from(group.children).some(btn => btn.dataset.value === params.get(key))) state[key] = params.get(key);
    }
    el("combine").checked = selection.length > 1;
    el("combine").onchange = () => {
      if (!el("combine").checked) {
        state.selectedProjects = state.selectedProjects.slice(-1);
        renderAll();
      }
    };
    el("reset").onclick = () => {
      Object.assign(state, defaults);
      el("combine").checked = false;
      el("basis").open = false;
      el("compare-grid").querySelectorAll("details").forEach(d => d.open = false);
      syncSegmentedUI();
      renderAll();
    };
    el("share").onclick = () => {
      const url = new URL(location.href);
      url.hash = "";
      url.search = new URLSearchParams({
        projects: state.selectedProjects.join(","), users: state.users, identity: state.identity, duration: state.duration
      });
      // 离线分享只复制配置，不泄露本地路径。
      const text = location.protocol === "file:" ?
        computeRequirement(data).selected.map(p => p.shortName).join(" + ") + " · " +
        el("metric-rec").innerText + " · " + el("metric-disk").innerText + " · " + el("metric-swap").innerText : url.href;
      copyToClipboard(text, el("share"));
    };
    document.querySelectorAll("[data-catalog]").forEach(link => {
      link.onclick = () => {
        el("prices").hidden = false;
        el("prices").open = true;
      };
    });
    if (location.hash === "#prices") {
      el("prices").hidden = false;
      el("prices").open = true;
    }
  }

  function bindSegmentedControls() {
    document.querySelectorAll("[data-control]").forEach((group) => {
      const key = group.getAttribute("data-control");
      group.querySelectorAll(".seg-btn").forEach((btn) => {
        btn.addEventListener("click", function () {
          state[key] = this.getAttribute("data-value");
          syncSegmentedUI();
          renderAll();
        });
      });
    });
  }

  function syncSegmentedUI() {
    document.querySelectorAll("[data-control]").forEach((group) => {
      const key = group.getAttribute("data-control");
      group.querySelectorAll(".seg-btn").forEach((btn) => {
        const active = btn.getAttribute("data-value") === state[key];
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
    });
  }

  // 仅 validUntil 以完整日期开头时有明确截止日。按北京时间保留截止日当天。
  function currentPlan(plan) {
    const end = /^(\d{4}-\d{2}-\d{2})/.exec(plan.validUntil || "");
    if (!end || Date.now() <= Date.parse(end[1] + "T23:59:59.999+08:00")) return plan;
    return {
      ...plan,
      expired: true,
      price1yNew: null, price1yReturning: null, price3yNew: null, price3yReturning: null,
      renewalEstimate1y: null, renewalSamePrice: false, renewalLevel: "warn",
      highlight: "活动已结束", renewalTag: "活动已结束，续费需重新询价",
      price1yNewNote: "旧报价已停止比较，请到厂商官网查询。", bestFor: ""
    };
  }

  function beijingDay() {
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function renderAll() {
    if (!state.data) return;
    const config = getConfig();
    state.day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const req = computeRequirement(state.data);

    renderProjects(state.data);
    renderSizing(req);
    const data = { ...state.data, plans: state.data.plans.map(currentPlan) };
    renderComparison(data, req, config);
    renderCatalogTable(data);
    if (state.guideProjects !== state.selectedProjects) {
      renderDeployGuides(req);
      state.guideProjects = state.selectedProjects;
    }
  }

  function loadEmbeddedPricing() {
    const embedded = document.getElementById("pricing-data-fallback");
    if (!embedded || !embedded.textContent) throw new Error("无法加载报价数据，请检查 pricing-data.json 和内嵌快照。");
    state.usingFallback = true;
    return JSON.parse(embedded.textContent);
  }

  async function loadPricingData() {
    if (location.protocol === "file:") return loadEmbeddedPricing();
    return fetch("./pricing-data.json", { cache: "no-cache" })
      .then(function (resp) {
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        return resp.json();
      })
      .catch(loadEmbeddedPricing);
  }

  document.addEventListener("DOMContentLoaded", function () {
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.data) {
        if (beijingDay() !== state.day) renderAll();
      }
    });
    bindSegmentedControls();
    syncSegmentedUI();

    loadPricingData()
      .then(function (data) {
        state.data = data;
        renderHeader(getConfig(), data);
        bindActions(data);
        syncSegmentedUI();
        renderAll();
      })
      .catch(function (err) {
        const grid = document.getElementById("compare-grid");
        grid.innerHTML =
          '<div class="alert-banner warning">数据加载失败：' +
          escapeHtml(err.message) +
          "</div>";
      });
  });
})();
