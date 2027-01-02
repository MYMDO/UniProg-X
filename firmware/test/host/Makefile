CXX := g++
SANITIZE ?=
CXXFLAGS := -std=gnu++17 -Wall -Wextra -g -O1 $(SANITIZE) -Istubs
SRCS := ../../src/protocol/OPUP.cpp ../../src/flash_bus.cpp ../../src/ota_manager.cpp fakes.cpp test_main.cpp
BIN := opup_host_test

.PHONY: test clean
test: $(BIN)
	./$(BIN)

$(BIN): $(SRCS) stubs/Arduino.h stubs/SPI.h stubs/Wire.h fakes.h
	$(CXX) $(CXXFLAGS) -o $@ $(SRCS)

clean:
	rm -f $(BIN)
