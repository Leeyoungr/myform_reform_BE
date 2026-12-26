const config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testTimeout: 30_000, // 캐시 없는 첫 실행
  // roots: ['<rootDir>/__test__'],
  testMatch: ['**/__test__/**/*.test.ts'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/**/*.d.ts'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1'
  },
  extensionsToTreatAsEsm: ['.ts'],
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      { useESM: true, diagnostics: { ignoreCodes: [151002] } }
    ]
  }
};

export default config;
