// 오늘의 투표(Daily Poll) 서버 함수 (Netlify Functions)
//
// 역할: 브라우저 → (이 함수) → Supabase 구조의 중간 서버.
//   - GET  : 모든 선택지 득표 조회 → { counts: { intro, interests, work, guestbook } }
//   - POST : { option } 을 받아 해당 선택지 득표를 1 증가시키고 새 값 반환
//
// 방명록(guestbook.js)·응원(cheers.js) 함수와 동일한 구조·키 사용 방식을 따른다.
// 비밀 키는 코드에 적지 않고 환경변수로만 읽는다.
//   - SUPABASE_URL
//   - SUPABASE_SECRET_KEY  (우선 사용. 없으면 SUPABASE_SERVICE_ROLE_KEY 로 폴백)
//
// 동시 투표에도 숫자가 틀어지지 않도록 Supabase RPC(increment_poll)로 원자적 +1 처리.

const { createClient } = require("@supabase/supabase-js");

// 허용하는 선택지 키. 여기 없는 값은 거부해 임의 행 생성·오염을 막는다.
const ALLOWED_OPTIONS = ["intro", "interests", "work", "guestbook"];

function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  };
}

function getClient() {
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// DB 행 배열 → { intro:n, ... } 형태. 없는 선택지는 0으로 채워 항상 모든 키를 반환.
function toCounts(rows) {
  const counts = {};
  ALLOWED_OPTIONS.forEach((o) => {
    counts[o] = 0;
  });
  (rows || []).forEach((row) => {
    if (row && typeof row.option === "string" && row.option in counts) {
      counts[row.option] = typeof row.count === "number" ? row.count : 0;
    }
  });
  return counts;
}

exports.handler = async function (event) {
  const supabase = getClient();
  if (!supabase) {
    return json(500, { error: "서버 설정이 완료되지 않았습니다." });
  }

  // ===== 조회 =====
  if (event.httpMethod === "GET") {
    try {
      const { data, error } = await supabase
        .from("poll_votes")
        .select("option, count");
      if (error) throw error;
      return json(200, { counts: toCounts(data) });
    } catch (e) {
      return json(500, { error: "투표 결과를 불러오지 못했습니다." });
    }
  }

  // ===== 투표(증가) =====
  if (event.httpMethod === "POST") {
    let payload;
    try {
      payload = JSON.parse(event.body || "{}");
    } catch (e) {
      return json(400, { error: "요청 형식이 올바르지 않습니다." });
    }

    const option =
      typeof payload.option === "string" ? payload.option.trim() : "";

    if (!ALLOWED_OPTIONS.includes(option)) {
      return json(400, { error: "알 수 없는 선택지입니다." });
    }

    try {
      const { error } = await supabase.rpc("increment_poll", {
        p_option: option,
      });
      if (error) throw error;

      // 증가 후 전체 최신 집계를 돌려줘 프런트가 바로 결과를 그릴 수 있게 함
      const { data, error: selErr } = await supabase
        .from("poll_votes")
        .select("option, count");
      if (selErr) throw selErr;

      return json(200, { counts: toCounts(data) });
    } catch (e) {
      return json(500, { error: "투표하지 못했습니다. 잠시 후 다시 시도해 주세요." });
    }
  }

  return json(405, { error: "지원하지 않는 요청입니다." });
};
