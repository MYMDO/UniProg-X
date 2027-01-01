// Fake drivers for host tests. They replace qspi_driver.cpp/spi_driver.cpp/
// i2c_driver.cpp/isp_driver.cpp and only record calls.
#pragma once
#include <string>
#include <vector>

struct CallLog {
  std::vector<std::string> calls;
  void add(const std::string &s) { calls.push_back(s); }
  void clear() { calls.clear(); }
  bool has(const std::string &s) const {
    for (auto &c : calls)
      if (c == s)
        return true;
    return false;
  }
};
extern CallLog g_log;
