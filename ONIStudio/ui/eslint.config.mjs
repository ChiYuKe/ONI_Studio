import parser from '@typescript-eslint/parser'

export default [
  {
    files:['src/**/*.{ts,tsx}', '**/*.mjs'],
    languageOptions:{parser},
    rules:{
      'no-async-promise-executor':'error',
      'no-constant-binary-expression':'error',
      'no-dupe-else-if':'error',
      'no-duplicate-imports':'error',
      'no-fallthrough':'error',
      'no-self-assign':'error',
      'no-unreachable':'error',
      'no-unsafe-finally':'error',
      'no-unused-private-class-members':'error',
      'use-isnan':'error',
    }
  },
  {
    files:['src/{oniSave,terrain,mapMaterials,mapHistory,recoveryStore,keyframes}.ts'],
    rules:{
      'no-restricted-imports':['error',{patterns:[{
        group:['react','react-dom','react/*','react-dom/*','./Shell','*.tsx','*.css'],
        message:'Keep data processing independent of the editor and window.'
      }]}]
    }
  }
]
