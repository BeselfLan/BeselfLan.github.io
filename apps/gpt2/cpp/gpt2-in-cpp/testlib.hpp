// testlib.hpp: load reference arrays, compare results, time code.
#pragma once
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <string>
#include <vector>

struct Array {
    std::vector<int> shape;
    std::vector<float> data;
};

inline void read_or_die(void* dst, size_t size, size_t n, FILE* f) {
    if (std::fread(dst, size, n, f) != n) { std::fprintf(stderr, "file is truncated\n"); std::exit(1); }
}

// Reads a file written by make_refs.py: records of
// [int32 name_len][name][int32 ndim][int32 dims...][float32 data...]
inline std::map<std::string, Array> load_refs(const std::string& path) {
    FILE* f = std::fopen(path.c_str(), "rb");
    if (!f) { std::fprintf(stderr, "cannot open %s (run make_refs.py first)\n", path.c_str()); std::exit(1); }
    std::map<std::string, Array> refs;
    int32_t name_len;
    while (std::fread(&name_len, 4, 1, f) == 1) {
        std::string name(name_len, '\0');
        read_or_die(&name[0], 1, name_len, f);
        int32_t ndim;
        read_or_die(&ndim, 4, 1, f);
        Array a;
        a.shape.resize(ndim);
        size_t n = 1;
        for (int i = 0; i < ndim; i++) {
            int32_t d;
            read_or_die(&d, 4, 1, f);
            a.shape[i] = d;
            n *= d;
        }
        a.data.resize(n);
        read_or_die(a.data.data(), 4, n, f);
        refs[name] = std::move(a);
    }
    std::fclose(f);
    return refs;
}

// Compares got[0..n) with want[0..n).
// Error per element = |got - want| / max(1, |want|): absolute for small values, relative for large ones.
// Prints the worst element and returns true if the worst error is <= tol and nothing is NaN.
inline bool check(const char* label, const float* got, const float* want, size_t n, double tol) {
    double worst_err = 0;
    size_t worst = 0;
    bool has_nan = false;
    for (size_t i = 0; i < n; i++) {
        if (std::isnan(got[i])) has_nan = true;
        double err = std::fabs((double)got[i] - want[i]) / std::fmax(1.0, std::fabs((double)want[i]));
        if (err > worst_err) { worst_err = err; worst = i; }
    }
    bool ok = !has_nan && worst_err <= tol;
    std::printf("%s  %-10s max error %.2e (index %zu: got %.6f, want %.6f), tolerance %.0e%s\n",
                ok ? "PASS" : "FAIL", label, worst_err, worst, got[worst], want[worst], tol,
                has_nan ? "  [NaN found]" : "");
    return ok;
}

struct Timer {
    std::chrono::steady_clock::time_point start = std::chrono::steady_clock::now();
    double ms() const {
        return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
    }
};

// Profiling: put PROFILE("name"); as the first line of a function to add its run time to a table.
// Not thread-safe: use it outside OpenMP parallel regions only.
inline std::map<std::string, double>& profile_table() {
    static std::map<std::string, double> table;
    return table;
}
struct ProfileScope {
    const char* name;
    Timer timer;
    ~ProfileScope() { profile_table()[name] += timer.ms(); }
};
#define PROFILE(name) ProfileScope profile_scope_{name, Timer{}}
