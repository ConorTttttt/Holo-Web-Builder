{
  description = "Flake for Holochain app development";

  inputs = {
    holonix.url = "github:holochain/holonix?ref=main-0.7";

    nixpkgs.follows = "holonix/nixpkgs";
    flake-parts.follows = "holonix/flake-parts";
  };

  outputs = inputs@{ flake-parts, ... }: flake-parts.lib.mkFlake { inherit inputs; } {
    systems = builtins.attrNames inputs.holonix.devShells;
    perSystem = { inputs', pkgs, ... }: {
      formatter = pkgs.nixpkgs-fmt;

      # Milestone 6: the minimal OCI static-website host (docs/hosting/container-deployment.md).
      # Reproducible (pinned nixpkgs; fixed creation date), non-root, no shell needed at run
      # time except busybox wget for the in-container health check. Load with:
      #   nix build .#static-host-image && docker load < result
      packages.static-host-image = pkgs.dockerTools.buildLayeredImage {
        name = "openweb-static-host";
        tag = "m6";
        contents = [ pkgs.caddy pkgs.busybox ];
        extraCommands = ''
          mkdir -p tmp srv/sites etc/openweb
          chmod 1777 tmp
        '';
        config = {
          User = "65532:65532";
          Entrypoint = [ "/bin/caddy" "run" "--config" "/etc/openweb/caddy.json" ];
          Env = [ "HOME=/tmp" "XDG_DATA_HOME=/tmp/caddy-data" "XDG_CONFIG_HOME=/tmp/caddy-config" ];
          ExposedPorts = { "8080/tcp" = { }; };
          Healthcheck = {
            Test = [ "CMD" "/bin/wget" "-q" "-O" "/dev/null" "http://127.0.0.1:8079/" ];
            Interval = 10000000000;
            Timeout = 3000000000;
            Retries = 3;
          };
          Labels = {
            "org.opencontainers.image.title" = "openweb-static-host";
            "org.opencontainers.image.description" = "Serves verified OpenWeb website releases read-only (Caddy, admin API disabled)";
          };
        };
      };

      devShells.default = pkgs.mkShell {
        inputsFrom = [ inputs'.holonix.devShells.default ];

        packages = (with pkgs; [
          nodejs_24
          binaryen
          caddy # M6: project-owned static host (the system Caddy is never used)
        ]);

        shellHook = ''
          export PS1='\[\033[1;34m\][holonix:\w]\$\[\033[0m\] '
        '';
      };
    };
  };
}