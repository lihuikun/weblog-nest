import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { TeamInvite, TeamInviteStatus } from './entities/team-invite.entity';
import { User } from '../user/entities/user.entity';
import { Category } from '../category/entities/category.entity';
import { Menu } from '../menu/entities/menu.entity';
import { Order, OrderStatus } from '../order/entities/order.entity';
import { CreateCategoryDto } from '../category/dto/create-category.dto';
import { UpdateCategoryDto } from '../category/dto/update-category.dto';

@Injectable()
export class TeamService implements OnModuleInit {
  private readonly logger = new Logger(TeamService.name);

  constructor(
    @InjectRepository(TeamInvite)
    private readonly teamInviteRepository: Repository<TeamInvite>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(Menu)
    private readonly menuRepository: Repository<Menu>,
  ) { }

  /**
   * 启动时补齐历史用户 teamId（个人团队）。
   */
  async onModuleInit(): Promise<void> {
    await this.ensureTeamIdForAllUsers();
  }

  /**
   * 确保用户存在 teamId。默认 teamId = user.id（个人团队）。
   */
  async ensureUserTeam(userId: number): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('用户不存在');
    }
    if (!user.teamId) {
      user.teamId = user.id;
      user.teamName = user.teamName || `Team-${user.id}`;
      user.isTeamLocked = false;
      await this.userRepository.save(user);
    }
    return user;
  }

  /**
   * 获取当前用户团队信息。
   */
  async getMyTeam(userId: number) {
    const user = await this.ensureUserTeam(userId);
    const teamId = user.teamId!;
    const categoriesPromise = this.categoryRepository.find({
      where: { teamId },
      order: { id: 'DESC' },
    });
    const teamMembersPromise = this.userRepository.find({
      where: { teamId },
      select: ['id', 'nickname', 'avatarUrl', 'email'],
      order: { id: 'ASC' },
    });
    const menuCountPromise = this.menuRepository.count({ where: { teamId } });

    await this.autoCompleteTimeoutOrders(teamId);

    const orderStatsPromise = this.orderRepository
      .createQueryBuilder('o')
      .select('COUNT(o.id)', 'orderCount')
      .addSelect(
        `SUM(CASE WHEN o.status = :completed THEN 1 ELSE 0 END)`,
        'completedOrderCount',
      )
      .where('o.teamId = :teamId', { teamId })
      .setParameters({ completed: OrderStatus.COMPLETED })
      .getRawOne<{
        orderCount: string;
        completedOrderCount: string | null;
      }>();

    const [categories, teamMembers, orderStatsRaw, menuCount] = await Promise.all([
      categoriesPromise,
      teamMembersPromise,
      orderStatsPromise,
      menuCountPromise,
    ]);

    const toInt = (v: string | null | undefined) => {
      const n = Number(v ?? 0);
      return Number.isFinite(n) ? n : 0;
    };
    const orderCount = toInt(orderStatsRaw?.orderCount);
    const completedOrderCount = toInt(orderStatsRaw?.completedOrderCount);
    // 团队被邀请加入的用户列表
    const invitedUsers = teamMembers
      .filter(m => m.id !== userId)
      .map(m => ({
        id: m.id,
        nickname: m.nickname,
        avatarUrl: m.avatarUrl,
        email: m.email,
      }));

    return {
      userId: user.id,
      teamId,
      teamName: user.teamName || `Team-${teamId}`,
      relationshipStartDate: user.relationshipStartDate || null,
      isTeamLocked: user.isTeamLocked,
      orderCount,
      completedOrderCount,
      menuCount,
      categories,
      invitedUsers,
    };
  }

  /**
   * 获取当前团队被邀请加入的用户信息（不包含自己）。
   */
  async getInvitedUsers(userId: number): Promise<Array<{ id: number; nickname?: string; avatarUrl?: string; email?: string }>> {
    const user = await this.ensureUserTeam(userId);
    const users = await this.userRepository.find({
      where: { teamId: user.teamId },
      select: ['id', 'nickname', 'avatarUrl', 'email'],
      order: { id: 'ASC' },
    });

    return users
      .filter(item => item.id !== userId)
      .map(item => ({
        id: item.id,
        nickname: item.nickname,
        avatarUrl: item.avatarUrl,
        email: item.email,
      }));
  }

  /**
   * 获取当前团队的恋爱纪念日。
   */
  async getRelationshipStartDate(userId: number): Promise<{ relationshipStartDate: string | null }> {
    const user = await this.ensureUserTeam(userId);
    return { relationshipStartDate: user.relationshipStartDate || null };
  }

  /**
   * 更新当前团队的恋爱纪念日，团队成员共享该日期。
   */
  async updateRelationshipStartDate(
    userId: number,
    relationshipStartDate: string,
  ): Promise<{ relationshipStartDate: string }> {
    const user = await this.ensureUserTeam(userId);
    await this.userRepository
      .createQueryBuilder()
      .update(User)
      .set({ relationshipStartDate })
      .where('teamId = :teamId', { teamId: user.teamId })
      .execute();

    return { relationshipStartDate };
  }

  /**
   * 获取团队菜单分类列表。
   */
  async getTeamCategories(userId: number): Promise<Category[]> {
    const user = await this.ensureUserTeam(userId);
    return this.categoryRepository.find({
      where: { teamId: user.teamId },
      order: { id: 'DESC' },
    });
  }

  /**
   * 获取团队菜单分类详情。
   */
  async getTeamCategoryById(userId: number, categoryId: number): Promise<Category> {
    const user = await this.ensureUserTeam(userId);
    const category = await this.categoryRepository.findOne({
      where: { id: categoryId, teamId: user.teamId },
    });
    if (!category) {
      throw new NotFoundException('分类不存在');
    }
    return category;
  }

  /**
   * 创建团队菜单分类。
   */
  async createTeamCategory(userId: number, dto: CreateCategoryDto): Promise<Category> {
    const user = await this.ensureUserTeam(userId);
    const category = this.categoryRepository.create({
      ...dto,
      teamId: user.teamId!,
    });
    return this.categoryRepository.save(category);
  }

  /**
   * 更新团队菜单分类。
   */
  async updateTeamCategory(userId: number, categoryId: number, dto: UpdateCategoryDto): Promise<Category> {
    const user = await this.ensureUserTeam(userId);
    await this.categoryRepository.update({ id: categoryId, teamId: user.teamId }, dto);
    const updated = await this.categoryRepository.findOne({
      where: { id: categoryId, teamId: user.teamId },
    });
    if (!updated) {
      throw new NotFoundException('分类不存在');
    }
    return updated;
  }

  /**
   * 删除团队菜单分类。
   */
  async deleteTeamCategory(userId: number, categoryId: number): Promise<{ success: boolean }> {
    const user = await this.ensureUserTeam(userId);
    const result = await this.categoryRepository.delete({
      id: categoryId,
      teamId: user.teamId,
    });
    if (result.affected === 0) {
      throw new NotFoundException('分类不存在');
    }
    return { success: true };
  }

  /**
   * 获取当前团队成员。
   */
  async getTeamMembers(userId: number): Promise<User[]> {
    const user = await this.ensureUserTeam(userId);
    return this.userRepository.find({
      where: { teamId: user.teamId },
      select: ['id', 'nickname', 'avatarUrl', 'email', 'teamId'],
      order: { id: 'ASC' },
    });
  }

  /** 管理后台：查看用户当前团队或其个人团队（原团队）的菜单。 */
  async getAdminTeamMenus(userId: number, scope: 'current' | 'original') {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('用户不存在');

    const teamId = scope === 'original' ? user.id : (user.teamId ?? user.id);
    const menus = await this.menuRepository.find({
      where: { teamId },
      select: ['id', 'teamId', 'title', 'categoryId', 'description', 'cover', 'price', 'createTime'],
      order: { id: 'DESC' },
    });

    return {
      userId: user.id,
      currentTeamId: user.teamId ?? user.id,
      originalTeamId: user.id,
      scope,
      menus,
    };
  }

  /** 管理后台：让误加入他人团队的用户回到个人团队。 */
  async restorePersonalTeam(userId: number) {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('用户不存在');
    if (user.teamId === user.id && !user.isTeamLocked) {
      throw new BadRequestException('用户当前已在自己的团队中');
    }

    user.teamId = user.id;
    user.teamName = `Team-${user.id}`;
    user.isTeamLocked = false;
    await this.userRepository.save(user);

    return {
      success: true,
      userId: user.id,
      teamId: user.id,
      teamName: user.teamName,
      isTeamLocked: false,
    };
  }

  /**
   * 创建邀请短链。
   */
  async createInvite(userId: number, expireDays: number = 7): Promise<{ code: string; expireAt: Date; inviteLink: string }> {
    const user = await this.ensureUserTeam(userId);
    if (user.isTeamLocked) {
      throw new ForbiddenException('加入他人团队后不能再发起邀请');
    }

    const code = await this.generateUniqueInviteCode();
    const expireAt = new Date(Date.now() + expireDays * 24 * 60 * 60 * 1000);
    const invite = this.teamInviteRepository.create({
      inviterUserId: user.id,
      targetTeamId: user.teamId!,
      code,
      status: TeamInviteStatus.PENDING,
      expireAt,
    });
    await this.teamInviteRepository.save(invite);

    const baseUrl = process.env.FRONTEND_URL || '';
    const inviteLink = baseUrl ? `${baseUrl.replace(/\/$/, '')}/invite/${code}` : code;
    return { code, expireAt, inviteLink };
  }

  /**
   * 登录/注册后自动处理邀请短链，完成加入团队。
   */
  async joinTeamByInviteCode(userId: number, inviteCode?: string): Promise<void> {
    if (!inviteCode) return;

    const user = await this.ensureUserTeam(userId);
    if (user.isTeamLocked) {
      throw new BadRequestException('你已加入团队，不能再次加入');
    }

    const invite = await this.teamInviteRepository.findOne({
      where: { code: inviteCode },
    });
    if (!invite) {
      throw new NotFoundException('邀请短链不存在');
    }
    if (invite.status !== TeamInviteStatus.PENDING) {
      throw new BadRequestException('邀请短链已失效');
    }
    if (invite.expireAt.getTime() <= Date.now()) {
      invite.status = TeamInviteStatus.EXPIRED;
      await this.teamInviteRepository.save(invite);
      throw new BadRequestException('邀请短链已过期');
    }
    if (invite.inviterUserId === user.id) {
      throw new BadRequestException('不能加入自己的团队');
    }

    const inviter = await this.userRepository.findOne({ where: { id: invite.inviterUserId } });

    user.teamId = invite.targetTeamId;
    user.teamName = inviter?.teamName || `Team-${invite.targetTeamId}`;
    user.isTeamLocked = true;
    await this.userRepository.save(user);

    invite.status = TeamInviteStatus.ACCEPTED;
    await this.teamInviteRepository.save(invite);
  }

  /**
   * 查询当前团队邀请列表。
   */
  async listInvites(userId: number): Promise<TeamInvite[]> {
    const user = await this.ensureUserTeam(userId);
    return this.teamInviteRepository.find({
      where: { targetTeamId: user.teamId },
      order: { id: 'DESC' },
    });
  }

  /**
   * 启动时补齐历史用户 teamId。
   */
  private async ensureTeamIdForAllUsers(): Promise<void> {
    const users = await this.userRepository.find({ select: ['id', 'teamId', 'teamName', 'isTeamLocked'] });
    for (const user of users) {
      try {
        if (!user.teamId) {
          user.teamId = user.id;
          user.teamName = user.teamName || `Team-${user.id}`;
          user.isTeamLocked = false;
          await this.userRepository.save(user);
        } else if (!user.teamName) {
          user.teamName = `Team-${user.teamId}`;
          await this.userRepository.save(user);
        }
      } catch (error) {
        this.logger.error(`补齐teamId失败 userId=${user.id}: ${error.message}`);
      }
    }
  }

  /**
   * 修改团队名称（团队成员都可修改）。
   */
  async updateTeamName(userId: number, teamName: string): Promise<{ success: boolean; teamName: string }> {
    const user = await this.ensureUserTeam(userId);
    const normalizedTeamName = teamName.trim();
    if (!normalizedTeamName) {
      throw new BadRequestException('团队名称不能为空');
    }

    await this.userRepository
      .createQueryBuilder()
      .update(User)
      .set({ teamName: normalizedTeamName })
      .where('teamId = :teamId', { teamId: user.teamId })
      .execute();

    return {
      success: true,
      teamName: normalizedTeamName,
    };
  }

  /**
   * 生成唯一短邀请码。
   */
  private async generateUniqueInviteCode(): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const code = randomBytes(4).toString('hex');
      const exists = await this.teamInviteRepository.findOne({ where: { code } });
      if (!exists) return code;
    }
    throw new BadRequestException('生成邀请码失败，请稍后重试');
  }

  private async autoCompleteTimeoutOrders(teamId: number): Promise<void> {
    await this.orderRepository
      .createQueryBuilder()
      .update(Order)
      .set({ status: OrderStatus.COMPLETED })
      .where('teamId = :teamId', { teamId })
      .andWhere('status = :status', { status: OrderStatus.MAKING })
      .andWhere('createTime <= DATE_SUB(NOW(), INTERVAL 1 DAY)')
      .execute();
  }
}
