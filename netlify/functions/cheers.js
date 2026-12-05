// 응원(Cheers) 서버 함수 (Netlify Functions)
//
// 역할: 브라우저 → (이 함수) → Supabase 구조의 중간 서버.
//   - GET  : 모든 작업의 응원 수 조회 → { counts: { galaga: 12, runner: 7 } }
//   - POST : { project } 를 받아 해당 작업의 응원 수를 1 증가시키고 새 값 반환
//
// 방명록 함수(guestbook.js)와 동일한 구조·키 사용 방식을 따른다.
// 비밀 키는 코드에 적지 않고 환경변수로만 읽는다.
//   - SUPABASE_URL
//   - SUPABASE_SECRET_KEY  (우선 사용. 없으면 SUPABASE_SERVICE_ROLE_KEY 로 폴백)
//
// 동시 클릭에도 숫자가 틀어지지 않도록, 증가는 Supabase RPC(increment_cheer)
// 안에서 원자적으로 처리한다(읽고-더하고-쓰는 경합 방지).

const { createClient } = require("@supabase/supabase-js");

// 허용하는 작업 키. 여기 없는 값은 거부해 임의 행 생성·오염을 막는다.
const ALLOWED_PROJECTS = ["galaga", "runner"];

// 공통 JSON 응답 헬퍼
function json(statusCode, body) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  };
}

// 환경변수로 Supabase 클라이언트 생성 (키는 코드에 없음)
function getClient() {
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    return null; // 환경변수 미설정
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// DB 행 배열 → { galaga: n, runner: m } 형태로 변환.
// 행이 없는 작업은 0 으로 채워, 프런트가 항상 모든 키를 받도록 한다.
function toCounts(rows) {
  const counts = {};
  ALLOWED_PROJECTS.forEach((p) => {
    counts[p] = 0;
  });
  (rows || []).forEach((row) => {
    if (row && typeof row.project === "string" && row.project in counts) {
      counts[row.project] = typeof row.count === "number" ? row.count : 0;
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
        .from("cheers")
        .select("project, count");

      if (error) throw error;
      return json(200, { counts: toCounts(data) });
    } catch (e) {
      return json(500, { error: "응원 수를 불러오지 못했습니다." });
    }
  }

  // ===== 증가 =====
  if (event.httpMethod === "POST") {
    let payload;
    try {
      payload = JSON.parse(event.body || "{}");
    } catch (e) {
      return json(400, { error: "요청 형식이 올바르지 않습니다." });
    }

    const project =
      typeof payload.project === "string" ? payload.project.trim() : "";

    // 서버 측 검증 (service_role 은 RLS 를 우회하므로 여기서 반드시 검사)
    if (!ALLOWED_PROJECTS.includes(project)) {
      return json(400, { error: "알 수 없는 작업입니다." });
    }

    try {
      // 원자적 +1. RPC 가 증가 후의 최신 count 를 반환한다.
      const { data, error } = await supabase.rpc("increment_cheer", {
        p_project: project,
      });

      if (error) throw error;

      // RPC 반환 형태(스칼라/배열)에 상관없이 숫자만 안전하게 추출
      let count = null;
      if (typeof data === "number") count = data;
      else if (Array.isArray(data) && data.length) {
        const first = data[0];
        count = typeof first === "number" ? first : first && first.count;
      } else if (data && typeof data.count === "number") count = data.count;

      return json(200, { project, count: typeof count === "number" ? count : null });
    } catch (e) {
      return json(500, { error: "응원하지 못했습니다. 잠시 후 다시 시도해 주세요." });
    }
  }

  // ===== 그 외 메서드 =====
  return json(405, { error: "지원하지 않는 요청입니다." });
};
