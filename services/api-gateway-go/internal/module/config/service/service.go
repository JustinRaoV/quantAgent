package service

import (
	"context"

	"quantagent/services/api-gateway-go/internal/module/config/dto"
	"quantagent/services/api-gateway-go/internal/module/config/repository"
)

type Service interface {
	GetAllConfigs(ctx context.Context) (dto.GetAllConfigsResponse, error)
	SetConfigs(ctx context.Context, req dto.SetConfigRequest) error
	InitSchema(ctx context.Context) error
}

type service struct {
	repo repository.Repository
}

func NewService(repo repository.Repository) Service {
	return &service{
		repo: repo,
	}
}

func (s *service) InitSchema(ctx context.Context) error {
	return s.repo.InitSchema(ctx)
}

func (s *service) GetAllConfigs(ctx context.Context) (dto.GetAllConfigsResponse, error) {
	items, err := s.repo.GetAllConfigs(ctx)
	if err != nil {
		return dto.GetAllConfigsResponse{}, err
	}
	// Return empty array instead of nil
	if items == nil {
		items = make([]dto.ConfigItem, 0)
	}
	return dto.GetAllConfigsResponse{Configs: items}, nil
}

func (s *service) SetConfigs(ctx context.Context, req dto.SetConfigRequest) error {
	for _, item := range req.Configs {
		if err := s.repo.SetConfig(ctx, item.Key, item.Value); err != nil {
			return err
		}
	}
	return nil
}
