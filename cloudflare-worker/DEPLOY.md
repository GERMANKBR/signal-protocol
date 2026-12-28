# Cloudflare Workers 무료 실시간(30초) 유료 게이트웨이 배포 가이드 (비용 \$0)

이 워커를 Cloudflare 무료 계정(하루 100,000회 호출 무료)에 올리면:
1. **1시간 지연 → 실시간(30초 캐시) 라이브 API**로 즉시 격상됩니다.
2. **공짜 뒷문 완전 차단**: `X-RapidAPI-Proxy-Secret` 헤더가 없는 직접 요청은 `HTTP 402 Payment Required` + K-SIGL 무료 맛보기(Top 3)와 RapidAPI 결제 링크만 반환합니다.
3. **영구 무료 Remote MCP 서버(`POST /mcp`)**가 함께 가동되어 임시 터널(`trycloudflare.com`) 없이 24시간 유지됩니다.

## 1분 무료 배포 방법

### 방법 A. Cloudflare 웹 대시보드에서 복붙 (설치 불필요)
1. [Cloudflare Dashboard](https://dash.cloudflare.com) 무료 가입 → **Workers & Pages** → **Create Worker** (`k-sigl-realtime-gateway`)
2. `worker.js` 파일 내용을 그대로 붙여넣고 **Deploy** 클릭 (`https://k-sigl-realtime-gateway.<your-subdomain>.workers.dev` 생성)
3. Worker **Settings → Variables and Secrets**에서 `RAPIDAPI_PROXY_SECRET` 추가 (RapidAPI Studio → `Settings` → `Firewall Settings`의 Secret 값 복사)
4. RapidAPI Studio → `Hub Listing → General → Base URL`을 방금 생성된 `workers.dev` 주소로 변경 후 **Save**
5. RapidAPI Studio → `Definitions → Endpoints`에 `GET /api/v1/agent-stream.sigl`과 `GET /api/v1/premium-all.json` 추가

### 방법 B. 터미널 명령어로 배포
```bash
cd cloudflare-worker
npx wrangler login
npx wrangler secret put RAPIDAPI_PROXY_SECRET
npx wrangler deploy
```
