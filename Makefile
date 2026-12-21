.PHONY: build test host frontend cli clean

build: host frontend cli
	chmod +x bin/excalidraw scripts/install.sh scripts/cli-smoke.sh

host:
	cmake -S host -B host/build -DCMAKE_BUILD_TYPE=Release
	cmake --build host/build

frontend:
	cd frontend && pnpm install && pnpm build

cli:
	cd cli && pnpm install
	rm -rf cli/runtime
	mkdir -p cli/runtime
	cp -aL cli/node_modules cli/runtime/node_modules
	@if find cli/runtime -type l | grep -q .; then echo "cli/runtime contains symlinks" >&2; exit 1; fi

test: host
	node --test tests/test_theme_parse.js tests/test_payload_parse.js tests/test_window_map.js
	ctest --test-dir host/build --output-on-failure
	cd frontend && pnpm test
	scripts/cli-smoke.sh

clean:
	rm -rf host/build frontend/dist cli/runtime
