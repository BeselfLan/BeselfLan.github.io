#!/bin/sh
# Builds the chat program: cpp/build.sh <out> [more compiler flags]
# One thread, with the SIMD hints of the owner's code and no thread library.
set -eu
out=$1
shift
src=$(cd "$(dirname "$0")" && pwd)
cxx=${CXX:-g++}
if ! command -v "$cxx" >/dev/null 2>&1; then
  echo "GPT-2's program needs a C++17 compiler, and '$cxx' is not installed." >&2
  exit 1
fi
mkdir -p "$(dirname "$out")"
exec "$cxx" -std=c++17 -O3 -fopenmp-simd "$@" -I "$src/gpt2-in-cpp" -o "$out" \
  "$src/chat.cpp" "$src/gpt2-in-cpp/gpt2.cpp" "$src/gpt2-in-cpp/ops.cpp"
