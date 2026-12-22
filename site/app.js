/**
 * MUMU 开源 AI 云主机配型与报价计算器核心脚本
 * 零第三方框架依赖，支持 HTTP(S) / GitHub Pages 动态加载 pricing-data.json，
 * 本地 file:// 模式直接读取内置数据快照。
 *
 * 价格比较原则：
 * - 任何价格为 null（未确认 / 官网实时询价）的档位均显示「未确认」，严禁参与最低价计算或被标为「更省」。
 * - 仅当阿里云与腾讯云在当前所选周期均有已核实数字报价时，才展示「首年更省 / 3年总计更省」徽章。
 */
(function () {
  "use strict";

  const state = {
    selectedProjects: ["openwebui"],
    users: "personal", // personal | team | prod
    identity: "new", // new | returning
    duration: "1y", // 1y | 3y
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

  function renderPriceValueHtml(num, unit, isAccent) {
    if (!isConfirmedPrice(num)) {
      return '<div class="price-cell-val unconfirmed">未确认<span class="price-cell-unit">（见实时页）</span></div>';
    }
    return (
      '<div class="price-cell-val' +
      (isAccent ? " accent" : "") +
      '">' +
      formatYuan(num) +
      '<span class="price-cell-unit">' +
      escapeHtml(unit) +
      "</span></div>"
    );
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
      note = "20+ 人生产环境或多套 AI 栈同机部署建议 8核16G 起步，保障高峰期并发响应与知识库检索稳定。";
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

  function renderHeader(config, data) {
    document.title = config.site.title;
    document.getElementById("site-title").textContent = config.site.title;
    document.getElementById("site-subtitle").textContent = config.site.subtitle;
    const verified = (config.site && config.site.priceVerifiedDate) || data.verifiedDate || "2026-12-22";
    document.getElementById("verified-date-badge").textContent = "核对日期：" + verified;
    document.getElementById("disclosure-short-badge").textContent = config.disclosure.shortTag || "价格快照";
    document.getElementById("price-disclaimer-text").textContent =
      "仅展示官方页面已核实公开标价（核对日期 " + verified + "），未确认项标为「未确认」且不参与最低价对比，实际以云厂商活动页实时价格为准。";
    document.getElementById("footer-disclosure").textContent = config.disclosure.fullText;
    document.getElementById("footer-author").textContent =
      "维护方：" + config.site.author + " · 核价基准：" + verified;

    const repoEl = document.getElementById("footer-repo");
    if (config.site.repoUrl && !isPlaceholderUrl(config.site.repoUrl)) {
      repoEl.innerHTML =
        '模板仓库：<a href="' +
        escapeHtml(config.site.repoUrl) +
        '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(config.site.repoUrl) +
        "</a>";
    } else {
      repoEl.textContent = "可在本地 templates 目录查阅部署文档。";
    }

    const icpEl = document.getElementById("footer-icp");
    if (config.site.icpBeian) {
      icpEl.textContent = "备案号：" + config.site.icpBeian;
      icpEl.classList.remove("hidden");
    } else {
      icpEl.classList.add("hidden");
    }

    const fallbackNotice = document.getElementById("fallback-notice");
    if (state.usingFallback) {
      fallbackNotice.classList.remove("hidden");
    } else {
      fallbackNotice.classList.add("hidden");
    }
  }

  function renderProjects(data) {
    const grid = document.getElementById("project-grid");
    grid.innerHTML = data.projects
      .map((p) => {
        const isSelected = state.selectedProjects.includes(p.id);
        return (
          '<button type="button" class="project-card' +
          (isSelected ? " selected" : "") +
          '" data-project-id="' +
          escapeHtml(p.id) +
          '" aria-pressed="' +
          (isSelected ? "true" : "false") +
          '">' +
          '<div class="project-card-top">' +
          '<span class="project-name">' +
          escapeHtml(p.shortName) +
          "</span>" +
          '<span class="check-box">' +
          (isSelected ? "✓" : "") +
          "</span>" +
          "</div>" +
          '<span class="project-badge' +
          (p.requiresGpu ? " gpu" : "") +
          '">' +
          escapeHtml(p.badge) +
          "</span>" +
          '<p class="project-desc">' +
          escapeHtml(p.summary) +
          "</p>" +
          "</button>"
        );
      })
      .join("");

    grid.querySelectorAll(".project-card").forEach((btn) => {
      btn.addEventListener("click", function () {
        const id = this.getAttribute("data-project-id");
        const exists = state.selectedProjects.includes(id);
        if (exists) {
          if (state.selectedProjects.length > 1) {
            state.selectedProjects = state.selectedProjects.filter((item) => item !== id);
          }
        } else {
          state.selectedProjects = state.selectedProjects.concat([id]);
        }
        renderAll();
      });
    });
  }

  function renderComfyWarning(req) {
    const banner = document.getElementById("comfy-warning");
    if (req.hasComfy) {
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  function renderSizing(req) {
    document.getElementById("metric-min").textContent = req.minCpu + "核 " + req.minRamGb + "G";
    document.getElementById("metric-min-sub").textContent = req.onlyComfy
      ? "仅作调度/网关节点参考（非生图）"
      : "入门估算，请按实际负载验证";

    document.getElementById("metric-rec").textContent = req.recCpu + "核 " + req.recRamGb + "G";
    document.getElementById("metric-rec-sub").textContent = req.onlyComfy
      ? "官方最低 4GB VRAM+8GB RAM，流畅推荐 8~16GB+ VRAM"
      : "日常更稳妥的推荐档位（基于官方文档估算）";

    document.getElementById("metric-swap").textContent = req.swapGb + " GB Swap";
    document.getElementById("metric-swap-sub").textContent = "内存缓冲建议，不能保证避免 OOM";

    document.getElementById("metric-disk").textContent = req.diskGb + " GB+ SSD";
    document.getElementById("metric-disk-sub").textContent = "含 Docker 镜像、日志与持久化数据";

    document.getElementById("sizing-note").textContent = req.note;
  }

  function buildCloudCardHtml(pick, otherCost, providerKey, config) {
    const p = pick.plan;
    const c = pick.cost;
    const selfConfirmed = isConfirmedPrice(c.compareTotal);
    const otherConfirmed = isConfirmedPrice(otherCost.compareTotal);
    const bothConfirmed = selfConfirmed && otherConfirmed;
    const isWinner = bothConfirmed && c.compareTotal < otherCost.compareTotal;
    const providerCfg = config[providerKey];
    const durationLabel = state.duration === "3y" ? "3年总计更省" : "首年更省";
    const highlightPrimary = state.duration === "3y" ? "threeYear" : "firstYear";

    let badgeHtml = "";
    if (p.expired) {
      badgeHtml = '<span class="winner-badge neutral">需重新询价</span>';
    } else if (isWinner) {
      badgeHtml = '<span class="winner-badge">' + durationLabel + "</span>";
    } else if (!selfConfirmed) {
      badgeHtml = '<span class="winner-badge neutral">价格未确认</span>';
    } else if (!otherConfirmed) {
      badgeHtml = '<span class="winner-badge neutral">仅本侧有公开标价</span>';
    }

    return (
      '<article class="cloud-card ' +
      providerKey +
      (isWinner ? " winner" : "") +
      '" data-provider="' +
      providerKey +
      '" data-plan-id="' +
      escapeHtml(p.id) +
      '" data-price-confirmed="' +
      (selfConfirmed ? "true" : "false") +
      '">' +
      '<div class="cloud-head">' +
      "<div>" +
      '<span class="provider-tag ' +
      providerKey +
      '">' +
      escapeHtml(p.providerName) +
      " · " +
      escapeHtml(p.highlight) +
      "</span>" +
      '<h3 class="plan-name">' +
      escapeHtml(p.name) +
      "</h3>" +
      '<div class="plan-line">' +
      escapeHtml(p.productLine) +
      " · " +
      escapeHtml(pick.fitTag) +
      "</div>" +
      "</div>" +
      badgeHtml +
      "</div>" +
      '<div class="price-block">' +
      "<div>" +
      '<div class="price-cell-label">' +
      (state.identity === "new" ? "首年公开标价" : "老客年付公开价") +
      "</div>" +
      renderPriceValueHtml(c.firstYear, "/年", highlightPrimary === "firstYear") +
      "</div>" +
      "<div>" +
      '<div class="price-cell-label">次年续费核实价</div>' +
      renderPriceValueHtml(c.renewal1y, "/年", false) +
      "</div>" +
      "<div>" +
      '<div class="price-cell-label">3年公开标价</div>' +
      renderPriceValueHtml(c.threeYear, "/3年", highlightPrimary === "threeYear") +
      "</div>" +
      "</div>" +
      '<div class="renewal-pill ' +
      escapeHtml(p.renewalLevel) +
      '">' +
      escapeHtml(p.renewalTag) +
      "</div>" +
      '<ul class="spec-list">' +
      "<li><strong>算力内存：</strong>" +
      p.cpu +
      "核 " +
      p.ramGb +
      "G</li>" +
      "<li><strong>系统盘：</strong>" +
      escapeHtml(p.disk) +
      "</li>" +
      "<li><strong>公网带宽：</strong>" +
      escapeHtml(p.bandwidth) +
      "</li>" +
      "<li><strong>流量政策：</strong>" +
      escapeHtml(p.traffic) +
      "</li>" +
      '<li style="grid-column:1/-1;"><strong>活动有效期：</strong>' +
      escapeHtml(p.validUntil || "以官方活动页实时展示为准") +
      "</li>" +
      "</ul>" +
      '<p class="plan-note"><strong>2026-12-22 核价依据与说明：</strong>' +
      escapeHtml(p.price1yNewNote) +
      "<br>" +
      escapeHtml(p.bestFor) +
      "</p>" +
      '<button type="button" class="cta-btn ' +
      providerKey +
      '" data-cta-provider="' +
      providerKey +
      '">' +
      escapeHtml(providerCfg.buttonText) +
      " →</button>" +
      "</article>"
    );
  }

  function renderComparison(data, req, config) {
    const aliPick = pickBestPlan(data.plans, "aliyun", req);
    const txPick = pickBestPlan(data.plans, "tencent", req);

    const grid = document.getElementById("compare-grid");
    grid.innerHTML =
      buildCloudCardHtml(aliPick, txPick.cost, "aliyun", config) +
      buildCloudCardHtml(txPick, aliPick.cost, "tencent", config);

    grid.querySelectorAll("[data-cta-provider]").forEach((btn) => {
      btn.addEventListener("click", function () {
        const providerKey = this.getAttribute("data-cta-provider");
        handleCtaClick(providerKey, config);
      });
    });
  }

  function renderCatalogTable(data) {
    const tbody = document.getElementById("catalog-tbody");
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
  }

  function renderDeployGuides(req) {
    const container = document.getElementById("deploy-list");
    container.innerHTML = req.selected
      .map((p) => {
        const cmdText = p.quickCommands.join("\n");
        const pitfallsHtml = p.pitfalls
          .map((tip) => "<li>" + escapeHtml(tip) + "</li>")
          .join("");
        return (
          '<div class="deploy-item">' +
          '<div class="deploy-item-head">' +
          '<span class="deploy-item-title">' +
          escapeHtml(p.name) +
          (p.requiresGpu ? " · 参考命令（未实测）" : " · 新装命令") + "</span>" +
          '<button type="button" class="copy-btn" data-copy-id="' +
          escapeHtml(p.id) +
          '">一键复制命令</button>' +
          "</div>" +
          '<pre class="code-block" id="cmd-' +
          escapeHtml(p.id) +
          '">' +
          escapeHtml(cmdText) +
          "</pre>" +
          '<ul class="pitfall-list">' +
          pitfallsHtml +
          "</ul>" +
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
    function markCopied() {
      const origin = btnEl.textContent;
      btnEl.textContent = "已复制 ✓";
      btnEl.classList.add("copied");
      setTimeout(function () {
        btnEl.textContent = origin;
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
      document.execCommand("copy");
      onSuccess();
    } catch (_e) {
      // 忽略旧环境失败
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

  function renderAll() {
    if (!state.data) return;
    const config = getConfig();
    const req = computeRequirement(state.data);
    renderHeader(config, state.data);
    renderProjects(state.data);
    renderComfyWarning(req);
    renderSizing(req);
    const data = { ...state.data, plans: state.data.plans.map(currentPlan) };
    renderComparison(data, req, config);
    renderCatalogTable(data);
    renderDeployGuides(req);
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
      if (!document.hidden) renderAll();
    });
    bindSegmentedControls();
    syncSegmentedUI();

    loadPricingData()
      .then(function (data) {
        state.data = data;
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
