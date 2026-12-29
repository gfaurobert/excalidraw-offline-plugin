.PHONY: build test host frontend cli clean

build: host frontend cli
	chmod +x bin/excalidraw scripts/install.sh scripts/setup.sh scripts/launch.sh scripts/cli-smoke.sh
	@scripts/setup.sh --write-stamp

host:
	cmake -S host -B host/build -DCMAKE_BUILD_TYPE=Release
	cmake --build host/build

frontend:
	cd frontend && pnpm install && pnpm build

cli:
	cd cli && pnpm install
	rm -rf cli/runtime
	mkdir -p cli/runtime
	cp -rL --no-preserve=links cli/node_modules cli/runtime/node_modules
	@if find cli/runtime -type l | grep -q .; then echo "cli/runtime contains symlinks" >&2; exit 1; fi

test: host
	node --test tests/test_theme_parse.js tests/test_payload_parse.js tests/test_window_map.js tests/test_setup_prebuilt.js tests/test_live_draw_cli.js tests/test_sketch_compiler.js tests/test_line_tracer.js tests/test_security_bounds.js tests/test_export_button_css.js
	ctest --test-dir host/build --output-on-failure
	cd frontend && pnpm test
	scripts/cli-smoke.sh

clean:
	rm -rf host/build frontend/dist cli/runtime .setup-stamp
