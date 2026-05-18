
module.exports = async function handler(req, res) {
  function send(body) {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(JSON.stringify(body));
  }

  const url = req.query.url || "https://production-superbet-offer-br.freetls.fastly.net/v3/subscription/pt-BR/live";

  const first = (...v) => v.find(x => x !== undefined && x !== null && x !== "") ?? null;
  const num = (v) => {
    if (v && typeof v === "object") return null;
    const n = Number(String(v ?? "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };

  function walk(o, cb, p = "", d = 0) {
    if (!o || typeof o !== "object" || d > 12) return;
    cb(o, p);
    if (Array.isArray(o)) {
      o.forEach((x, i) => walk(x, cb, p + "[" + i + "]", d + 1));
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === "object") walk(v, cb, p ? p + "." + k : k, d + 1);
    }
  }

  function merge(t, s) {
    if (!s || typeof s !== "object") return t;
    if (Array.isArray(s)) return t;
    for (const [k, v] of Object.entries(s)) {
      if (v && typeof v === "object" && !Array.isArray(v)) t[k] = merge(t[k] || {}, v);
      else if (t[k] === undefined || t[k] === null || t[k] === "") t[k] = v;
    }
    return t;
  }

  function payloads(text) {
    const out = [];
    for (const block of String(text || "").split(/\n\s*\n/)) {
      const lines = block.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trim());
      if (lines.length) {
        try { out.push(JSON.parse(lines.join("\n"))); } catch {}
      }
    }
    return out;
  }

  function ids(o) {
    const arr = [];
    walk(o, x => {
      for (const [k, v] of Object.entries(x)) {
        if ((typeof v === "string" || typeof v === "number") && /event|fixture|match|resource|id/i.test(k)) {
          const s = String(v).replace(/^(event|fixture|match|resource|tournament):/, "");
          if (/^\d{4,}$/.test(s) && !arr.includes(s)) arr.push(s);
        }
      }
    });
    return arr;
  }

  const TEAMS = ["Atlanta Hawks","Boston Celtics","Brooklyn Nets","Charlotte Hornets","Chicago Bulls","Cleveland Cavaliers","Dallas Mavericks","Denver Nuggets","Detroit Pistons","Golden State Warriors","Houston Rockets","Indiana Pacers","Los Angeles Lakers","Miami Heat","Minnesota Timberwolves","New York Knicks","Oklahoma City Thunder","Phoenix Suns","Toronto Raptors","Utah Jazz","Washington Wizards","Milwaukee Bucks","Sacramento Kings","Memphis Grizzlies","Orlando Magic","Philadelphia 76ers","Portland Trail Blazers","San Antonio Spurs"];

  function text(o) {
    const a = [];
    walk(o, x => {
      for (const v of Object.values(x)) if (typeof v === "string" && v.length > 1 && v.length < 200) a.push(v);
    });
    return [...new Set(a)].join(" | ");
  }

  function name(x) {
    return first(x?.name, x?.caption, x?.label, x?.displayName, x?.shortName, x?.title, x?.localizedName, x?.value, x?.text);
  }

  function teams(o) {
    const f = o.fixture || o.event || o.match || o;
    const arr = [f.competitors, f.participants, f.teams, o.competitors, o.participants, o.teams].find(Array.isArray);
    let home = arr?.[0] ? name(arr[0]) : first(name(f.home), name(f.homeTeam), o.homeTeam, o.home);
    let away = arr?.[1] ? name(arr[1]) : first(name(f.away), name(f.awayTeam), o.awayTeam, o.away);
    const title = name(f) || name(o) || "";
    if ((!home || !away) && title) {
      const p = String(title).split(/\s+x\s+|\s+vs\.?\s+|\s+v\s+/i);
      if (p.length >= 2) { home = home || p[0]; away = away || p[1]; }
    }
    const txt = text(o);
    const found = [];
    for (const t of TEAMS) {
      const m = txt.match(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:\\s*\\([^)]*\\))?", "i"));
      if (m) found.push(m[0]);
    }
    if (!home && found[0]) home = found[0];
    if (!away && found[1]) away = found[1];
    return { home: home || "Evento Superbet", away: away || "Aguardando nome" };
  }

  function scores(o) {
    const s = o.inplay_stats || o.inplayStats || o.live_stats || o.liveStats || o.stats || o.score || o.scoreboard || o;
    let homeScore = num(first(s.home_score, s.homeScore, s.scoreHome, s.home?.score, o.homeScore, o.scoreHome));
    let awayScore = num(first(s.away_score, s.awayScore, s.scoreAway, s.away?.score, o.awayScore, o.scoreAway));
    let homeQ1 = num(first(s.home_q1, s.homeQ1, s.q1Home, s.period1Home, o.homeQ1, o.q1Home));
    walk(o, x => {
      for (const [k, v] of Object.entries(x)) {
        const key = k.toLowerCase(), val = num(v);
        if (val === null) continue;
        if (homeScore === null && /home.*score|score.*home|competitor1.*score|participant1.*score|team1.*score/.test(key)) homeScore = val;
        if (awayScore === null && /away.*score|score.*away|competitor2.*score|participant2.*score|team2.*score/.test(key)) awayScore = val;
        if (homeQ1 === null && /q1.*home|home.*q1|period1.*home|first.*home|quarter1.*home/.test(key)) homeQ1 = val;
      }
    });
    return { homeScore, awayScore, homeQ1 };
  }

  function markets(o) {
    let odd = null, line = null, totalLine = null, homeLine = null, awayLine = null;
    const odds = [], lines = [];
    walk(o, x => {
      const label = String(first(x.name, x.caption, x.marketName, x.outcomeName, x.label, x.description, x.type, x.marketType, "")).toLowerCase();
      for (const [k, v] of Object.entries(x)) {
        const val = num(v), key = k.toLowerCase();
        if (val === null) continue;
        if (val > 1.01 && val < 20 && (/odd|price|decimal|coefficient|value/.test(key) || label)) odds.push(val);
        if (val >= 35 && val <= 170 && (/line|point|total|handicap|spread|threshold|argument/.test(key) || label)) lines.push(val);
      }
      const od = num(first(x.odd, x.odds, x.price, x.value, x.decimalOdds, x.coefficient, x.currentPrice, x.displayOdds, x.outcomeOdds, x.display_price));
      const ln = num(first(x.line, x.point, x.points, x.total, x.handicap, x.spread, x.threshold, x.specifier, x.argument));
      if (ln && label.includes("total")) totalLine ??= ln;
      if (ln && (label.includes("home") || label.includes("casa") || label.includes("time 1"))) homeLine ??= ln;
      if (ln && (label.includes("away") || label.includes("fora") || label.includes("time 2"))) awayLine ??= ln;
      if (od && od > 1.01 && od < 20 && (label.includes("over") || label.includes("acima") || label.includes("mais") || label.includes("total") || ln)) {
        if (!odd || Math.abs(od - 1.72) < Math.abs(odd - 1.72)) { odd = od; line = ln; }
      }
    });
    if (!odd && odds.length) odd = odds.sort((a,b)=>Math.abs(a-1.72)-Math.abs(b-1.72))[0];
    if (!line && lines.length) line = lines.sort((a,b)=>Math.abs(a-56)-Math.abs(b-56))[0];
    if (!totalLine) totalLine = lines.find(x => x >= 100 && x <= 150) || null;
    if (!homeLine) homeLine = lines.find(x => x >= 45 && x <= 75) || null;
    return { odd, line, totalLine, homeLine, awayLine, oddsCount: odds.length, linesCount: lines.length };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    const r = await fetch(url, { signal: controller.signal, headers: { accept: "text/event-stream,application/json,text/plain,*/*", origin: "https://superbet.bet.br", referer: "https://superbet.bet.br/", "user-agent": "Mozilla/5.0" }});
    clearTimeout(timeout);
    if (!r.ok) return send({ connected: false, games: [], error: "Superbet HTTP " + r.status });

    const rd = r.body.getReader();
    const dec = new TextDecoder();
    let raw = "", start = Date.now();
    while (Date.now() - start < 4800) {
      const chunk = await rd.read().catch(() => ({ done: true }));
      if (chunk.done) break;
      raw += dec.decode(chunk.value, { stream: true });
      if (raw.length > 3500000) break;
    }
    try { rd.cancel(); } catch {}

    const ps = payloads(raw);
    const objects = [];
    for (const p of ps) {
      walk(p, (o, path) => {
        if (!o || typeof o !== "object") return;
        const found = ids(o);
        const relevant = ("fixture" in o || "inplay_stats" in o || "markets" in o || "event_id" in o || "eventId" in o || "fixture_id" in o || found.length);
        if (relevant) objects.push({ o, path, ids: found });
      });
    }

    const groups = new Map();
    for (const it of objects) {
      const list = it.ids.length ? it.ids : [String(first(it.o.event_id, it.o.eventId, it.o.id, it.o.fixture?.id, it.path))];
      for (const id of list) {
        if (!id) continue;
        if (!groups.has(id)) groups.set(id, { id, obj: {}, paths: [] });
        const g = groups.get(id);
        merge(g.obj, it.o);
        g.paths.push(it.path);
      }
    }

    const all = [...groups.values()];
    for (const g of all) {
      const rawObj = JSON.stringify(g.obj).slice(0, 220000);
      for (const other of all) {
        if (g === other) continue;
        if (rawObj.includes('"' + other.id + '"') || rawObj.includes(":" + other.id) || rawObj.includes("event:" + other.id)) merge(g.obj, other.obj);
      }
    }

    const games = all.map(g => {
      const tm = teams(g.obj), sc = scores(g.obj), mk = markets(g.obj);
      const homeProjection = mk.homeLine ? Math.round(mk.homeLine + 4) : (sc.homeQ1 ? Math.round(sc.homeQ1 * 4) : null);
      const awayProjection = mk.awayLine ? Math.round(mk.awayLine + 4) : null;
      const totalProjection = mk.totalLine ? Math.round(mk.totalLine + 8) : (homeProjection && awayProjection ? homeProjection + awayProjection : null);
      return {
        id: g.id, home: tm.home, away: tm.away,
        competition: first(g.obj.fixture?.competition?.name, g.obj.fixture?.competitionName, g.obj.competitionName, g.obj.tournamentName, g.obj.league, "Superbet E-Sport Basquete"),
        period: first(g.obj.inplay_stats?.period, g.obj.inplay_stats?.currentPeriod, g.obj.period, g.obj.status, g.obj.liveStatus, "Ao vivo"),
        homeScore: sc.homeScore, awayScore: sc.awayScore, homeQ1: sc.homeQ1,
        teamTotalOdd: mk.odd, teamTotalLine: mk.line, totalLine: mk.totalLine, homeLine: mk.homeLine, awayLine: mk.awayLine,
        totalProjection, homeProjection, awayProjection,
        debugMarket: { odds: mk.oddsCount, lines: mk.linesCount }
      };
    }).filter(g => g.home && g.away && g.home !== "Evento Superbet" && g.away !== "Aguardando nome")
      .sort((a,b) => ((b.teamTotalOdd ? 1 : 0) - (a.teamTotalOdd ? 1 : 0)) || ((b.teamTotalLine ? 1 : 0) - (a.teamTotalLine ? 1 : 0)) || ((b.homeScore ? 1 : 0) - (a.homeScore ? 1 : 0)))
      .slice(0, 150);

    send({ connected: true, provider: "v23-alerta-final", games: uniqueGames, debug: { bytes: raw.length, payloads: ps.length, objects: objects.length, groups: groups.size, games: uniqueGames.length }});
  } catch (e) {
    send({ connected: false, games: [], error: e && e.message ? e.message : String(e) });
  }
};