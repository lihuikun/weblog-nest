import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUserId } from '../common/decorators/require-role.decorator';
import { CreateTeamInviteDto } from './dto/create-team-invite.dto';
import { UpdateTeamNameDto } from './dto/update-team-name.dto';
import { JoinTeamDto } from './dto/join-team.dto';
import { UpdateRelationshipStartDateDto } from './dto/update-relationship-start-date.dto';
import { TeamService } from './team.service';
import { CreateCategoryDto } from '../category/dto/create-category.dto';
import { UpdateCategoryDto } from '../category/dto/update-category.dto';
import { RequireRole } from '../common/decorators/require-role.decorator';
import { Role } from '../user/entities/user.entity';

@ApiTags('团队管理')
@ApiBearerAuth('bearer')
@UseGuards(AuthGuard)
@Controller('team')
export class TeamController {
  constructor(private readonly teamService: TeamService) { }

  @Get('me')
  @ApiOperation({ summary: '获取当前用户团队信息' })
  async getMyTeam(@CurrentUserId() userId: number) {
    return this.teamService.getMyTeam(userId);
  }

  @Post('invites')
  @ApiOperation({ summary: '创建团队邀请短链' })
  @ApiBody({ type: CreateTeamInviteDto })
  async createInvite(
    @CurrentUserId() userId: number,
    @Body() dto: CreateTeamInviteDto,
  ) {
    return this.teamService.createInvite(userId, dto.expireDays);
  }

  @Post('join')
  @ApiOperation({ summary: '输入邀请码加入团队' })
  @ApiBody({ type: JoinTeamDto })
  async joinTeam(
    @CurrentUserId() userId: number,
    @Body() dto: JoinTeamDto,
  ) {
    await this.teamService.joinTeamByInviteCode(userId, dto.inviteCode);
    return { success: true };
  }

  @Put('name')
  @ApiOperation({ summary: '修改团队名称（团队成员均可）' })
  @ApiBody({ type: UpdateTeamNameDto })
  async updateTeamName(
    @CurrentUserId() userId: number,
    @Body() dto: UpdateTeamNameDto,
  ) {
    return this.teamService.updateTeamName(userId, dto.teamName);
  }

  @Get('anniversary')
  @ApiOperation({ summary: '获取团队恋爱纪念日' })
  async getAnniversary(@CurrentUserId() userId: number) {
    return this.teamService.getRelationshipStartDate(userId);
  }

  @Put('anniversary')
  @ApiOperation({ summary: '设置团队恋爱纪念日' })
  @ApiBody({ type: UpdateRelationshipStartDateDto })
  async updateAnniversary(
    @CurrentUserId() userId: number,
    @Body() dto: UpdateRelationshipStartDateDto,
  ) {
    return this.teamService.updateRelationshipStartDate(userId, dto.relationshipStartDate);
  }

  @Get('categories')
  @ApiOperation({ summary: '获取团队菜单分类列表' })
  async getTeamCategories(@CurrentUserId() userId: number) {
    return this.teamService.getTeamCategories(userId);
  }

  @Get('categories/:id')
  @ApiOperation({ summary: '获取团队菜单分类详情' })
  async getTeamCategoryById(
    @CurrentUserId() userId: number,
    @Param('id', ParseIntPipe) categoryId: number,
  ) {
    return this.teamService.getTeamCategoryById(userId, categoryId);
  }

  @Post('categories')
  @ApiOperation({ summary: '创建团队菜单分类' })
  @ApiBody({ type: CreateCategoryDto })
  async createTeamCategory(
    @CurrentUserId() userId: number,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.teamService.createTeamCategory(userId, dto);
  }

  @Put('categories/:id')
  @ApiOperation({ summary: '更新团队菜单分类' })
  @ApiBody({ type: UpdateCategoryDto })
  async updateTeamCategory(
    @CurrentUserId() userId: number,
    @Param('id', ParseIntPipe) categoryId: number,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.teamService.updateTeamCategory(userId, categoryId, dto);
  }

  @Delete('categories/:id')
  @ApiOperation({ summary: '删除团队菜单分类' })
  async deleteTeamCategory(
    @CurrentUserId() userId: number,
    @Param('id', ParseIntPipe) categoryId: number,
  ) {
    return this.teamService.deleteTeamCategory(userId, categoryId);
  }

  @Get('admin/users/:userId/menus/:scope')
  @RequireRole(Role.ADMIN, Role.SUBADMIN)
  @ApiOperation({ summary: '管理后台查看用户当前团队或原个人团队菜单' })
  async getAdminTeamMenus(
    @Param('userId', ParseIntPipe) userId: number,
    @Param('scope') scope: string,
  ) {
    if (scope !== 'current' && scope !== 'original') {
      throw new BadRequestException('scope 仅支持 current 或 original');
    }
    return this.teamService.getAdminTeamMenus(userId, scope);
  }

  @Post('admin/users/:userId/restore-personal')
  @RequireRole(Role.ADMIN, Role.SUBADMIN)
  @ApiOperation({ summary: '管理后台将误加入团队的用户恢复到个人团队' })
  async restorePersonalTeam(@Param('userId', ParseIntPipe) userId: number) {
    return this.teamService.restorePersonalTeam(userId);
  }
}
