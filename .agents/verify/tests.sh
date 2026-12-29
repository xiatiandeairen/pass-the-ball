#!/bin/sh
# 校验插件、检查类型、跑全部测试，再把结果写成批量脚本认得的 cargo 文本格式。
cd "$(dirname "$0")/../.." || exit 2
out=$(mktemp -d); types=.claude-plugin/types
if [ ! -d "$types/claude-code" ]; then echo "缺少 $types：在 Claude Code 里加载一次这个插件就会生成"; exit 2; fi
claude plugin validate . </dev/null >"$out/validate.txt" 2>&1 & v=$!
tsc -p . </dev/null >"$out/tsc.txt" 2>&1 & t=$!
claude plugin test . </dev/null >"$out/test.txt" 2>&1; code=$?
wait $v || { cat "$out/validate.txt"; code=1; }
wait $t || { cat "$out/tsc.txt"; code=1; }
cat "$out/test.txt"
sed -nE 's/^\((pass|fail)\) ([^ ]+).*/test \2 ... \1/p' "$out/test.txt" | sed -e 's/pass$/ok/' -e 's/fail$/FAILED/' >"$out/record.txt"
echo "record=$out/record.txt format=cargo-text"
exit $code
