package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"quantagent/services/api-gateway-go/internal/module/auth/dto"
	"quantagent/services/api-gateway-go/internal/module/auth/repository"
	"quantagent/services/api-gateway-go/internal/pkg/jwt"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

var (
	ErrInvalidCredentials = errors.New("invalid username or password")
	ErrUsernameTaken      = errors.New("username already taken")
)

type Service interface {
	Login(ctx context.Context, req dto.LoginRequest) (dto.LoginResponse, error)
	Register(ctx context.Context, req dto.RegisterRequest) (dto.LoginResponse, error)
	InitDefaultAdmin(ctx context.Context, defaultPassword string) error
}

type service struct {
	repo      repository.Repository
	jwtSecret string
}

func NewService(repo repository.Repository, jwtSecret string) Service {
	return &service{
		repo:      repo,
		jwtSecret: jwtSecret,
	}
}

func (s *service) InitDefaultAdmin(ctx context.Context, defaultPassword string) error {
	_ = s.repo.InitSchema(ctx)

	_, _, err := s.repo.GetUserByUsername(ctx, "admin")
	if err == nil {
		// Admin already exists
		return nil
	}
	if !errors.Is(err, repository.ErrUserNotFound) {
		return err
	}

	if defaultPassword == "" {
		defaultPassword = "admin"
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(defaultPassword), bcrypt.DefaultCost)
	if err != nil {
		return err
	}

	admin := dto.User{
		ID:       "user_admin_001",
		Username: "admin",
		Role:     "admin",
	}

	return s.repo.CreateUser(ctx, admin, string(hash))
}

func (s *service) Login(ctx context.Context, req dto.LoginRequest) (dto.LoginResponse, error) {
	user, hash, err := s.repo.GetUserByUsername(ctx, req.Username)
	if err != nil {
		if errors.Is(err, repository.ErrUserNotFound) {
			return dto.LoginResponse{}, ErrInvalidCredentials
		}
		return dto.LoginResponse{}, err
	}

	if err := bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.Password)); err != nil {
		return dto.LoginResponse{}, ErrInvalidCredentials
	}

	token, err := jwt.GenerateToken(s.jwtSecret, user.ID, user.Role, 24*time.Hour)
	if err != nil {
		return dto.LoginResponse{}, err
	}

	return dto.LoginResponse{
		Token: token,
		User:  user,
	}, nil
}

// Register creates a new user with role "user" and returns a JWT for immediate login.
func (s *service) Register(ctx context.Context, req dto.RegisterRequest) (dto.LoginResponse, error) {
	// Check uniqueness
	_, _, err := s.repo.GetUserByUsername(ctx, req.Username)
	if err == nil {
		return dto.LoginResponse{}, ErrUsernameTaken
	}
	if !errors.Is(err, repository.ErrUserNotFound) {
		return dto.LoginResponse{}, err
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		return dto.LoginResponse{}, err
	}

	userID := fmt.Sprintf("user_%s", uuid.NewString()[:12])
	user := dto.User{
		ID:       userID,
		Username: req.Username,
		Role:     "user",
	}

	if err := s.repo.CreateUser(ctx, user, string(hash)); err != nil {
		return dto.LoginResponse{}, err
	}

	token, err := jwt.GenerateToken(s.jwtSecret, user.ID, user.Role, 24*time.Hour)
	if err != nil {
		return dto.LoginResponse{}, err
	}

	return dto.LoginResponse{
		Token: token,
		User:  user,
	}, nil
}
