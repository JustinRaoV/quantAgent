package service

import (
	"context"
	"fmt"

	"quantagent/services/api-gateway-go/internal/module/strategy_template/dto"
	"quantagent/services/api-gateway-go/internal/module/strategy_template/repository"

	"github.com/google/uuid"
)

// Service exposes the public API for strategy template management.
type Service interface {
	SaveTemplate(ctx context.Context, userID string, req dto.SaveTemplateRequest) (dto.StrategyTemplate, error)
	ListTemplates(ctx context.Context, userID string, limit int) (dto.ListTemplatesResponse, error)
	DeleteTemplate(ctx context.Context, userID, templateID string) error
}

type service struct {
	repo repository.Repository
}

func NewService(repo repository.Repository) Service {
	return &service{repo: repo}
}

func (s *service) SaveTemplate(ctx context.Context, userID string, req dto.SaveTemplateRequest) (dto.StrategyTemplate, error) {
	t := dto.StrategyTemplate{
		ID:           fmt.Sprintf("tmpl_%s", uuid.NewString()[:12]),
		UserID:       userID,
		Name:         req.Name,
		PresetID:     req.PresetID,
		StrategyText: req.StrategyText,
		Symbols:      req.Symbols,
		Interval:     req.Interval,
		Params:       req.Params,
	}

	if err := s.repo.Save(ctx, t); err != nil {
		return dto.StrategyTemplate{}, err
	}
	return t, nil
}

func (s *service) ListTemplates(ctx context.Context, userID string, limit int) (dto.ListTemplatesResponse, error) {
	return s.repo.List(ctx, userID, limit)
}

func (s *service) DeleteTemplate(ctx context.Context, userID, templateID string) error {
	return s.repo.Delete(ctx, userID, templateID)
}
