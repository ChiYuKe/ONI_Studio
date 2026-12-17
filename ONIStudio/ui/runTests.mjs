import {readdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'

// The live editor test requires a built UI and runs with the browser suite.
const files = readdirSync('.').filter(name=>name.endsWith('.test.mjs') && name!=='live-mcp.test.mjs')
if (!files.length) throw Error('No unit tests found')
const result = spawnSync(process.execPath,['--experimental-strip-types','--test','--test-reporter=spec',...files],{stdio:'inherit'})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
