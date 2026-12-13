import { defineConfig } from 'vite';

// 빌드 결과(dist/)를 어느 주소 아래에 올려도 돌아가게 상대 경로로 (GitHub Pages는 https://<계정>.github.io/<저장소>/ 아래에 올라감)
export default defineConfig({
  base: './',
  // 플레이 로그에 남기는 빌드 시각 (어느 배포판의 기록인지)
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
});
