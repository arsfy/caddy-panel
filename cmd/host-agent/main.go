package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"caddy-panel/internal/hostagent"
)

func main() {
	if err := run(); err != nil {
		slog.Error("content host agent stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	var cfg hostagent.Config
	flag.StringVar(&cfg.Project, "project", "caddy-panel", "Compose project name")
	flag.StringVar(&cfg.StateDir, "state-dir", "/var/lib/caddy-panel-agent", "private runtime and Compose override directory")
	flag.StringVar(&cfg.ContentRoot, "content-root", "", "existing host directory for managed sites")
	flag.Func("external-root", "existing host directory available for browsing, repeatable", func(dir string) error {
		cfg.ExternalRoots = append(cfg.ExternalRoots, dir)
		return nil
	})
	flag.BoolVar(&cfg.AllowAnyPath, "allow-any-path", false,
		"allow browsing and mounting any host directory read-only (system, credential and panel directories excluded)")
	flag.Func("compose-file", "Compose file, repeatable with the base file first", func(file string) error {
		cfg.ComposeFiles = append(cfg.ComposeFiles, file)
		return nil
	})
	flag.Parse()
	if len(cfg.ComposeFiles) == 0 {
		cfg.ComposeFiles = []string{"docker-compose.yml"}
	}

	if !filepath.IsAbs(cfg.StateDir) {
		return errors.New("state directory must be absolute")
	}
	if err := os.MkdirAll(cfg.StateDir, 0700); err != nil {
		return err
	}
	var err error
	cfg.StateDir, err = filepath.EvalSymlinks(cfg.StateDir)
	if err != nil {
		return err
	}
	state, err := os.Stat(cfg.StateDir)
	if err != nil {
		return err
	}
	if state.Mode().Perm()&0077 != 0 {
		return errors.New("agent state directory must be private (mode 0700)")
	}
	lock, err := os.OpenFile(filepath.Join(cfg.StateDir, "agent.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return fmt.Errorf("lock agent state directory: %w", err)
	}

	agent, err := hostagent.NewServer(cfg)
	if err != nil {
		return err
	}
	socket := hostagent.SocketPath(cfg.StateDir)
	info, err := os.Lstat(socket)
	if err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return fmt.Errorf("%s is not a Unix socket", socket)
		}
		if err := os.Remove(socket); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	listener, err := net.Listen("unix", socket)
	if err != nil {
		return err
	}
	defer listener.Close()
	if err := os.Chmod(socket, 0600); err != nil {
		return err
	}

	server := &http.Server{
		Handler:           agent.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      165 * time.Second,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	serveErr := make(chan error, 1)
	go func() { serveErr <- server.Serve(listener) }()
	slog.Info("content host agent ready", "socket", socket, "composeOverride", filepath.Join(cfg.StateDir, "compose.content.json"))
	select {
	case err := <-serveErr:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 155*time.Second)
		defer cancel()
		return server.Shutdown(shutdown)
	}
}
